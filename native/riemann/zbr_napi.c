/*
 * N-API boundary for zbr_samples (P14-T02). Node-API is Node's ABI-stable C interface, so the addon does not depend
 * on V8 internals. The boundary is deliberately small:
 *
 *   info()                                   -> { abi, kernel, build }
 *   forward(input: Uint8Array, spec: Int32Array(6))  -> Uint8Array | number (a ZBR_E_* code)
 *   inverse(stream: Uint8Array, spec: Int32Array(6)) -> Uint8Array | number
 *
 * spec = [width, channels, inter, predictor, levels, layout]. The output is a fresh ArrayBuffer of exactly the size
 * the kernel reports, and the kernel writes every byte of it. An error is returned as a number (never thrown), so the
 * TypeScript caller can fall back to the reference, which raises the reference's own error. Inputs are read in place
 * and never written. No thread, handle or reference outlives a call.
 */
#include <node_api.h>
#include <stdio.h>
#include <string.h>

#include "zbr_samples.h"

#ifndef ZBR_BUILD_TAG
#define ZBR_BUILD_TAG "unknown"
#endif

static napi_value make_u32(napi_env env, uint32_t v) {
  napi_value out;
  napi_create_uint32(env, v, &out);
  return out;
}

static int read_args(napi_env env, napi_callback_info cb, const uint8_t **data, size_t *len, zbr_spec *spec) {
  size_t argc = 2;
  napi_value argv[2];
  if (napi_get_cb_info(env, cb, &argc, argv, NULL, NULL) != napi_ok || argc != 2) return 0;
  bool is_ta = false;
  napi_typedarray_type type;
  size_t n;
  void *p;
  napi_value ab;
  size_t off;
  if (napi_is_typedarray(env, argv[0], &is_ta) != napi_ok || !is_ta) return 0;
  if (napi_get_typedarray_info(env, argv[0], &type, &n, &p, &ab, &off) != napi_ok || type != napi_uint8_array) return 0;
  *data = (const uint8_t *)p;
  *len = n;
  if (napi_is_typedarray(env, argv[1], &is_ta) != napi_ok || !is_ta) return 0;
  if (napi_get_typedarray_info(env, argv[1], &type, &n, &p, &ab, &off) != napi_ok || type != napi_int32_array || n != 6) return 0;
  const int32_t *s = (const int32_t *)p;
  for (int i = 0; i < 6; i++) if (s[i] < 0) return 0;
  spec->abi = ZBR_ABI_VERSION;
  spec->width = (uint32_t)s[0]; spec->channels = (uint32_t)s[1]; spec->inter = (uint32_t)s[2];
  spec->predictor = (uint32_t)s[3]; spec->levels = (uint32_t)s[4]; spec->layout = (uint32_t)s[5];
  return 1;
}

static napi_value run(napi_env env, napi_callback_info cb, int inverse) {
  const uint8_t *in;
  size_t len, need = 0;
  zbr_spec spec;
  if (!read_args(env, cb, &in, &len, &spec)) return make_u32(env, ZBR_E_SPEC);
  int e = inverse ? zbr_inverse_size(&spec, in, len, &need) : zbr_forward_size(&spec, len, &need);
  if (e) return make_u32(env, (uint32_t)e);
  void *buf = NULL;
  napi_value ab, out;
  if (napi_create_arraybuffer(env, need, &buf, &ab) != napi_ok) return make_u32(env, ZBR_E_NOMEM);
  e = inverse ? zbr_inverse(&spec, in, len, (uint8_t *)buf, need) : zbr_forward(&spec, in, len, (uint8_t *)buf, need);
  if (e) return make_u32(env, (uint32_t)e);
  if (napi_create_typedarray(env, napi_uint8_array, need, ab, 0, &out) != napi_ok) return make_u32(env, ZBR_E_NOMEM);
  return out;
}

static napi_value js_forward(napi_env env, napi_callback_info cb) { return run(env, cb, 0); }
static napi_value js_inverse(napi_env env, napi_callback_info cb) { return run(env, cb, 1); }

static napi_value js_info(napi_env env, napi_callback_info cb) {
  (void)cb;
  napi_value obj, v;
  napi_create_object(env, &obj);
  napi_set_named_property(env, obj, "abi", make_u32(env, zbr_abi_version()));
  napi_create_string_utf8(env, "zbr_samples", NAPI_AUTO_LENGTH, &v);
  napi_set_named_property(env, obj, "kernel", v);
  napi_create_string_utf8(env, ZBR_BUILD_TAG, NAPI_AUTO_LENGTH, &v);
  napi_set_named_property(env, obj, "build", v);
  return obj;
}

static napi_value init(napi_env env, napi_value exports) {
  napi_property_descriptor props[] = {
    { "info", NULL, js_info, NULL, NULL, NULL, napi_enumerable, NULL },
    { "forward", NULL, js_forward, NULL, NULL, NULL, napi_enumerable, NULL },
    { "inverse", NULL, js_inverse, NULL, NULL, NULL, napi_enumerable, NULL },
  };
  napi_define_properties(env, exports, sizeof(props) / sizeof(props[0]), props);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
