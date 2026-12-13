/*
 * SPDX-FileCopyrightText: Copyright 2025 the Regents of the University of California, Nerfstudio Team and contributors. All rights reserved.
 * SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
 * SPDX-License-Identifier: Apache-2.0
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

#include <torch/extension.h>
#include <c10/cuda/CUDAGuard.h>
#include <c10/cuda/CUDAException.h>
#include "Config.h"

#if GSPLAT_BUILD_3DGS

#    include <ATen/Dispatch.h>
#    include <ATen/core/Tensor.h>
#    include <ATen/cuda/Atomic.cuh>
#    include <c10/cuda/CUDAStream.h>
#    include <cooperative_groups.h>

#    include "Common.h"
#    include "Rasterization.h"
#    include "RasterizeToPixels3DGSDevice.cuh"
#    include "Utils.cuh"
#    include "Dispatch.h"

namespace gsplat::capacity
{
using SupportedChannels = dispatch::IntParam<GSPLAT_NUM_CHANNELS>;

namespace cg = cooperative_groups;

template<uint32_t CDIM, typename scalar_t>
__global__ void rasterize_to_pixels_3dgs_bwd_kernel(
    const uint32_t I,
    const uint32_t N,
    const int64_t n_isects,
    const bool packed,
    // fwd inputs
    const vec2 *__restrict__ means2d,         // [..., N, 2] or [nnz, 2]
    const vec3 *__restrict__ conics,          // [..., N, 3] or [nnz, 3]
    const scalar_t *__restrict__ colors,      // [..., N, CDIM] or [nnz, CDIM]
    const scalar_t *__restrict__ opacities,   // [..., N] or [nnz]
    const scalar_t *__restrict__ backgrounds, // [..., CDIM] or [nnz, CDIM]
    const bool *__restrict__ masks,           // [..., tile_height, tile_width]
    const uint32_t image_width,
    const uint32_t image_height,
    const uint32_t tile_size,
    const uint32_t tile_width,
    const uint32_t tile_height,
    const uint32_t block_offset,
    const int64_t *__restrict__ tile_offsets, // [..., tile_height, tile_width]
    const int32_t *__restrict__ flatten_ids,  // [n_isects]
    // fwd outputs
    const scalar_t *__restrict__ render_alphas, // [..., image_height, image_width, 1]
    const int32_t *__restrict__ last_ids,       // [..., image_height, image_width]
    // grad outputs
    const scalar_t *__restrict__ v_render_colors, // [..., image_height,
                                                  // image_width, CDIM]
    const scalar_t *__restrict__ v_render_alphas, // [..., image_height, image_width, 1]
    // grad inputs
    vec2 *__restrict__ v_means2d_abs,  // [..., N, 2] or [nnz, 2]
    vec2 *__restrict__ v_means2d,      // [..., N, 2] or [nnz, 2]
    vec3 *__restrict__ v_conics,       // [..., N, 3] or [nnz, 3]
    scalar_t *__restrict__ v_colors,   // [..., N, CDIM] or [nnz, CDIM]
    scalar_t *__restrict__ v_opacities, // [..., N] or [nnz]
    float *__restrict__ partials, // [n_isects, 8, 9], unique writer
    uint8_t *__restrict__ writes // [n_isects,8], exact original terminal-write activity
)
{
    auto block              = cg::this_thread_block();
    auto linear_block_index = block.group_index().x + block_offset;
    dim3 block_index(
        linear_block_index / (tile_width * tile_height),
        (linear_block_index / tile_width) % tile_height,
        linear_block_index % tile_width
    );

    uint32_t image_id = block_index.x;
    uint32_t tile_id  = block_index.y * tile_width + block_index.z;
    uint32_t i        = block_index.y * tile_size + block.thread_index().y;
    uint32_t j        = block_index.z * tile_size + block.thread_index().x;

    tile_offsets    += image_id * tile_height * tile_width;
    render_alphas   += image_id * image_height * image_width;
    last_ids        += image_id * image_height * image_width;
    v_render_colors += image_id * image_height * image_width * CDIM;
    v_render_alphas += image_id * image_height * image_width;
    if(backgrounds != nullptr)
    {
        backgrounds += image_id * CDIM;
    }
    if(masks != nullptr)
    {
        masks += image_id * tile_height * tile_width;
    }

    // when the mask is provided, do nothing and return if
    // this tile is labeled as False
    if(masks != nullptr && !masks[tile_id])
    {
        return;
    }

    const float px       = (float)j + 0.5f;
    const float py       = (float)i + 0.5f;
    // clamp this value to the last pixel
    const int32_t pix_id = min(i * image_width + j, image_width * image_height - 1);

    // keep not rasterizing threads around for reading data
    bool inside = (i < image_height && j < image_width);

    // have all threads in tile process the same gaussians in batches
    // first collect gaussians between range.x and range.y in batches
    // which gaussians to look through in this tile
    const int64_t range_start = tile_offsets[tile_id];
    const int64_t range_end
        = (image_id == I - 1) && (tile_id == tile_width * tile_height - 1) ? n_isects : tile_offsets[tile_id + 1];
    const uint32_t block_size       = block.size();
    const int64_t num_intersections = range_end - range_start;
    const int64_t num_batches       = (num_intersections + block_size - 1) / block_size;

    extern __shared__ int s[];
    int32_t *id_batch      = (int32_t *)s;                                            // [block_size]
    vec3 *xy_opacity_batch = reinterpret_cast<vec3 *>(&id_batch[block_size]);         // [block_size]
    vec3 *conic_batch      = reinterpret_cast<vec3 *>(&xy_opacity_batch[block_size]); // [block_size]
    float *rgbs_batch      = (float *)&conic_batch[block_size];                       // [block_size * CDIM]

    // this is the T AFTER the last gaussian in this pixel
    float T_final           = 1.0f - render_alphas[pix_id];
    float T                 = T_final;
    // the contribution from gaussians behind the current one
    float buffer[CDIM]      = {0.f};
    // index of last gaussian to contribute to this pixel
    const int32_t bin_final = inside ? last_ids[pix_id] : 0;

    // df/d_out for this pixel
    float v_render_c[CDIM];
#    pragma unroll
    for(uint32_t k = 0; k < CDIM; ++k)
    {
        v_render_c[k] = v_render_colors[pix_id * CDIM + k];
    }
    const float v_render_a = v_render_alphas[pix_id];

    // collect and process batches of gaussians
    // each thread loads one gaussian at a time before rasterizing
    const uint32_t tr              = block.thread_rank();
    cg::thread_block_tile<32> warp = cg::tiled_partition<32>(block);
    const int32_t warp_bin_final   = cg::reduce(warp, bin_final, cg::greater<int>());
    for(int64_t b = 0; b < num_batches; ++b)
    {
        // resync all threads before writing next batch of shared mem
        block.sync();

        // each thread fetch 1 gaussian from back to front
        // 0 index will be furthest back in batch
        // index of gaussian to load
        // batch_end_offset is relative to this tile's first intersection.
        const int64_t batch_end_offset = num_intersections - 1 - block_size * b;
        const int64_t remaining        = batch_end_offset + 1;
        const uint32_t batch_size      = static_cast<uint32_t>(remaining < block_size ? remaining : block_size);
        const int64_t idx              = range_start + batch_end_offset - tr;
        if(idx >= range_start)
        {
            int32_t g            = flatten_ids[idx]; // flatten index in [I * N] or [nnz]
            id_batch[tr]         = g;
            const vec2 xy        = means2d[g];
            const float opac     = opacities[g];
            xy_opacity_batch[tr] = {xy.x, xy.y, opac};
            conic_batch[tr]      = conics[g];
#    pragma unroll
            for(uint32_t k = 0; k < CDIM; ++k)
            {
                rgbs_batch[tr * CDIM + k] = colors[g * CDIM + k];
            }
        }
        // wait for other threads to collect the gaussians in batch
        block.sync();
        // process gaussians in the current batch for this pixel
        // 0 index is the furthest back gaussian in the batch
        const int64_t first_t64 = batch_end_offset > warp_bin_final ? batch_end_offset - warp_bin_final : 0;
        const uint32_t first_t  = first_t64 < batch_size ? static_cast<uint32_t>(first_t64) : batch_size;
        for(uint32_t t = first_t; t < batch_size; ++t)
        {
            bool valid = inside;
            if(batch_end_offset - t > bin_final)
            {
                valid = 0;
            }
            float alpha;
            float opac;
            vec2 delta;
            vec3 conic;
            float vis;

            if(valid)
            {
                conic                   = conic_batch[t];
                vec3 xy_opac            = xy_opacity_batch[t];
                opac                    = xy_opac.z;
                delta                   = {xy_opac.x - px, xy_opac.y - py};
                const GaussianWeight gw = eval_gaussian_weight(conic, delta.x, delta.y, opac);
                vis                     = gw.vis;
                alpha                   = gw.alpha;
                if(!gw.valid)
                {
                    valid = false;
                }
            }

            // if all threads are inactive in this warp, skip this loop
            if(!warp.any(valid))
            {
                continue;
            }
            float v_rgb_local[CDIM] = {0.f};
            vec3 v_conic_local      = {0.f, 0.f, 0.f};
            vec2 v_xy_local         = {0.f, 0.f};
            vec2 v_xy_abs_local     = {0.f, 0.f};
            float v_opacity_local   = 0.f;
            // initialize everything to 0, only set if the lane is valid
            if(valid)
            {
                // compute the current T for this gaussian
                float ra         = 1.0f / fmaxf(MIN_ONE_MINUS_ALPHA, 1.0f - alpha);
                T               *= ra;
                // update v_rgb for this gaussian
                const float fac  = alpha * T;
#    pragma unroll
                for(uint32_t k = 0; k < CDIM; ++k)
                {
                    v_rgb_local[k] = fac * v_render_c[k];
                }
                // contribution from this pixel
                float v_alpha = 0.f;
#    pragma unroll
                for(uint32_t k = 0; k < CDIM; ++k)
                {
                    v_alpha += (rgbs_batch[t * CDIM + k] * T - buffer[k] * ra) * v_render_c[k];
                }

                v_alpha += T_final * ra * v_render_a;
                // contribution from background pixel
                if(backgrounds != nullptr)
                {
                    float accum = 0.f;
#    pragma unroll
                    for(uint32_t k = 0; k < CDIM; ++k)
                    {
                        accum += backgrounds[k] * v_render_c[k];
                    }
                    v_alpha += -T_final * ra * accum;
                }

                if(opac * vis <= MAX_ALPHA)
                {
                    const float v_sigma = -opac * vis * v_alpha;
                    v_conic_local
                        = {0.5f * v_sigma * delta.x * delta.x,
                           v_sigma * delta.x * delta.y,
                           0.5f * v_sigma * delta.y * delta.y};
                    v_xy_local
                        = {v_sigma * (conic.x * delta.x + conic.y * delta.y),
                           v_sigma * (conic.y * delta.x + conic.z * delta.y)};
                    if(v_means2d_abs != nullptr)
                    {
                        v_xy_abs_local = {abs(v_xy_local.x), abs(v_xy_local.y)};
                    }
                    v_opacity_local = vis * v_alpha;
                }

#    pragma unroll
                for(uint32_t k = 0; k < CDIM; ++k)
                {
                    buffer[k] += rgbs_batch[t * CDIM + k] * fac;
                }
            }
            warpSum<CDIM>(v_rgb_local, warp);
            warpSum(v_conic_local, warp);
            warpSum(v_xy_local, warp);
            if(v_means2d_abs != nullptr)
            {
                warpSum(v_xy_abs_local, warp);
            }
            warpSum(v_opacity_local, warp);
            // D1c's only local-kernel arithmetic change is NONE: retain every
            // expression and warpSum above. Replace global floating atomics with
            // unique (intersection, warp, component) stores. Unvisited slots stay
            // zero in the caller's initialized buffer.
            if(warp.thread_rank() == 0)
            {
                const int64_t intersection = range_start + batch_end_offset - t;
                const int64_t slot = (intersection * 8 + tr / 32) * 9;
                partials[slot + 0] = v_xy_local.x;
                partials[slot + 1] = v_xy_local.y;
                partials[slot + 2] = v_conic_local.x;
                partials[slot + 3] = v_conic_local.y;
                partials[slot + 4] = v_conic_local.z;
                partials[slot + 5] = v_rgb_local[0];
                partials[slot + 6] = v_rgb_local[1];
                partials[slot + 7] = v_rgb_local[2];
                partials[slot + 8] = v_opacity_local;
                writes[intersection * 8 + tr / 32] = 1;
            }
        }
    }
}

// D1c diagnostic derivative of pinned gsplat commit
// 512d366b67073d77ca099ede742683c165dfc23b; original source SHA-256
// 00c7ef050aed6f79b6c6938b9a537da2ba23a74893dab6e95eee12c0ab2a120e.
// Production gsplat is untouched. Only final accumulation is replaced.
// Apache-2.0 original notices above are retained.

static void tensor_contract(const at::Tensor &tensor, at::ScalarType dtype,
                            at::IntArrayRef shape, const char *label)
{
    TORCH_CHECK(tensor.is_cuda() && tensor.scalar_type() == dtype
                && tensor.is_contiguous() && tensor.sizes() == shape,
                "D1c tensor contract differs: ", label);
}

std::tuple<at::Tensor, at::Tensor> collect_partials(
    const at::Tensor means2d, const at::Tensor conics,
    const at::Tensor colors, const at::Tensor opacities,
    const at::optional<at::Tensor> backgrounds, const at::optional<at::Tensor> masks,
    const at::Tensor tile_offsets, const at::Tensor flatten_ids,
    const at::Tensor render_alphas, const at::Tensor last_ids,
    const int64_t image_width, const int64_t image_height, const int64_t tile_size,
    const bool absgrad, const at::Tensor v_render_colors,
    const at::Tensor v_render_alphas, const bool compute_v_backgrounds)
{
    TORCH_CHECK(image_width == 512 && image_height == 384 && tile_size == 16,
                "D1c frozen image/tile geometry differs");
    TORCH_CHECK(!absgrad && !compute_v_backgrounds && !masks.has_value()
                && backgrounds.has_value(), "D1c native flags differ");
    TORCH_CHECK(means2d.dim() == 3, "Capacity means2d rank differs");
    const int64_t gaussians = means2d.size(1);
    TORCH_CHECK(gaussians == 4096 || gaussians == 8192 || gaussians == 16384,
                "Frozen capacity ladder differs");
    tensor_contract(means2d, at::kFloat, {1, gaussians, 2}, "means2d");
    tensor_contract(conics, at::kFloat, {1, gaussians, 3}, "conics");
    tensor_contract(colors, at::kFloat, {1, gaussians, 3}, "colors");
    tensor_contract(opacities, at::kFloat, {1, gaussians}, "opacities");
    tensor_contract(*backgrounds, at::kFloat, {1, 3}, "backgrounds");
    tensor_contract(tile_offsets, at::kLong, {1, 24, 32}, "tile_offsets");
    TORCH_CHECK(flatten_ids.dim() == 1, "D1c intersection rank differs");
    const int64_t count = flatten_ids.numel();
    TORCH_CHECK(count >= 0 && count <= gaussians * 768, "D1c intersection capacity exceeded");
    tensor_contract(flatten_ids, at::kInt, {count}, "flatten_ids");
    tensor_contract(render_alphas, at::kFloat, {1, 384, 512, 1}, "render_alphas");
    tensor_contract(last_ids, at::kInt, {1, 384, 512}, "last_ids");
    tensor_contract(v_render_colors, at::kFloat, {1, 384, 512, 3}, "v_render_colors");
    tensor_contract(v_render_alphas, at::kFloat, {1, 384, 512, 1}, "v_render_alphas");
    const c10::cuda::CUDAGuard guard(means2d.device());
    for(const auto &tensor : {conics, colors, opacities, *backgrounds, tile_offsets, flatten_ids,
                               render_alphas, last_ids, v_render_colors, v_render_alphas})
        TORCH_CHECK(tensor.device() == means2d.device(), "D1c tensors span devices");
    auto partials = at::zeros({count, 8, 9}, means2d.options());
    auto writes = at::zeros({count, 8}, means2d.options().dtype(at::kByte));
    if(count == 0) return {partials, writes};
    const int64_t shared = 256 * (sizeof(int32_t) + 2 * sizeof(vec3) + 3 * sizeof(float));
    C10_CUDA_CHECK(cudaFuncSetAttribute(rasterize_to_pixels_3dgs_bwd_kernel<3, float>,
                                       cudaFuncAttributeMaxDynamicSharedMemorySize, shared));
    rasterize_to_pixels_3dgs_bwd_kernel<3, float>
        <<<dim3(768, 1, 1), dim3(16, 16, 1), shared, at::cuda::getCurrentCUDAStream()>>>(
            1, gaussians, count, false,
            reinterpret_cast<const vec2 *>(means2d.const_data_ptr<float>()),
            reinterpret_cast<const vec3 *>(conics.const_data_ptr<float>()),
            colors.const_data_ptr<float>(), opacities.const_data_ptr<float>(),
            backgrounds->const_data_ptr<float>(), nullptr,
            512, 384, 16, 32, 24, 0, tile_offsets.const_data_ptr<int64_t>(),
            flatten_ids.const_data_ptr<int32_t>(), render_alphas.const_data_ptr<float>(),
            last_ids.const_data_ptr<int32_t>(), v_render_colors.const_data_ptr<float>(),
            v_render_alphas.const_data_ptr<float>(), nullptr, nullptr, nullptr, nullptr, nullptr,
            partials.data_ptr<float>(), writes.data_ptr<uint8_t>());
    C10_CUDA_KERNEL_LAUNCH_CHECK();
    return {partials, writes};
}

__device__ __forceinline__ float flush_subnormal_signed(float value)
{
    const uint32_t bits = __float_as_uint(value);
    return (bits & 0x7f800000u) == 0 ? __uint_as_float(bits & 0x80000000u) : value;
}

__global__ void reduce_partials_kernel(const float *__restrict__ partials,
                                     const uint8_t *__restrict__ writes,
                                     const int64_t *__restrict__ offsets,
                                     const int64_t *__restrict__ intersections,
                                     float *__restrict__ result, const uint32_t gaussians)
{
    const uint32_t slot = blockIdx.x * blockDim.x + threadIdx.x;
    if(slot >= gaussians * 9) return;
    const uint32_t gaussian = slot / 9;
    const uint32_t component = slot % 9;
    float value = 0.f;
    for(int64_t index = offsets[gaussian]; index < offsets[gaussian + 1]; ++index)
    {
        const int64_t intersection = intersections[index];
        for(uint32_t warp = 0; warp < 8; ++warp)
        {
            if(!writes[intersection * 8 + warp]) continue;
            const float term = partials[(intersection * 8 + warp) * 9 + component];
            // The production global float atomic flushes subnormal operands and
            // results. Explicit rounding plus bitwise FTZ makes this serial rule
            // independent of compiler fast-math settings and GPU scheduling.
            value = flush_subnormal_signed(__fadd_rn(flush_subnormal_signed(value),
                                                     flush_subnormal_signed(term)));
        }
    }
    result[slot] = value;
}

at::Tensor deterministic_reduce(const at::Tensor partials, const at::Tensor writes,
                                const at::Tensor offsets, const at::Tensor intersections)
{
    TORCH_CHECK(partials.dim() == 3, "D1c partial rank differs");
    const int64_t count = partials.size(0);
    TORCH_CHECK(offsets.dim() == 1, "Capacity CSR rank differs");
    const int64_t gaussians = offsets.numel() - 1;
    TORCH_CHECK(gaussians == 4096 || gaussians == 8192 || gaussians == 16384,
                "Frozen capacity ladder differs");
    TORCH_CHECK(count >= 0 && count <= gaussians * 768, "D1c reduction capacity exceeded");
    tensor_contract(partials, at::kFloat, {count, 8, 9}, "partials");
    tensor_contract(writes, at::kByte, {count, 8}, "writes");
    tensor_contract(offsets, at::kLong, {gaussians + 1}, "CSR offsets");
    tensor_contract(intersections, at::kLong, {count}, "CSR intersection order");
    TORCH_CHECK(writes.device() == partials.device() && offsets.device() == partials.device()
                && intersections.device() == partials.device(), "D1c reducer spans devices");
    const c10::cuda::CUDAGuard guard(partials.device());
    auto result = at::zeros({1, gaussians, 9}, partials.options());
    reduce_partials_kernel<<<dim3((gaussians * 9 + 255) / 256, 1, 1), dim3(256, 1, 1), 0, at::cuda::getCurrentCUDAStream()>>>(
        partials.const_data_ptr<float>(), writes.const_data_ptr<uint8_t>(), offsets.const_data_ptr<int64_t>(),
        intersections.const_data_ptr<int64_t>(), result.data_ptr<float>(), gaussians);
    C10_CUDA_KERNEL_LAUNCH_CHECK();
    return result;
}
} // namespace gsplat::capacity
#endif // GSPLAT_BUILD_3DGS

PYBIND11_MODULE(TORCH_EXTENSION_NAME, module)
{
    module.def("build_info", []() {
        pybind11::dict info;
        info["schema"] = "forensic-spatial-capacity-native/v1";
        info["capacityLevels"] = pybind11::make_tuple(4096, 8192, 16384);
        info["parentSourceSha256"] = "a8dc4336adfd4120d347ae03c2fd28ba66cdfbec0686185f36f53cf89c54dd6d";
        info["componentOrder"] = "means2d:2,conics:3,colors:3,opacities:1";
        info["originalSourceSha256"] = "00c7ef050aed6f79b6c6938b9a537da2ba23a74893dab6e95eee12c0ab2a120e";
        info["accumulation"] = "original active writes only; intersection ascending, then warp ascending; explicit binary32 RN and signed-zero FTZ";
        return info;
    });
    module.def("collect_partials", &gsplat::capacity::collect_partials);
    module.def("deterministic_reduce", &gsplat::capacity::deterministic_reduce);
}
