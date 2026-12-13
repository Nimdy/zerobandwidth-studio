"""Versioned display-domain measurements; no authenticity or geometry verdict.

SSIM follows the published Wang et al. formula, an 11x11 Gaussian (sigma1.5),
population moments, K1=.01/K2=.03 and unit range. Ours is per-channel RGB,
valid-window, no downsampling, not the original grayscale viewing-scale recipe.
Reference: https://www.cns.nyu.edu/~lcv/ssim/
"""
import math
import numpy as np

METRIC_SPEC = {
    'version':'rgb-unit-range-v1','domain':'exact decoded display RGB, uint8 divided by255; encoded values, not linear radiance',
    'psnr':{'range':1,'channels':'RGB pooled MSE','zeroMse':'psnrDb=null, perfect=true; positive infinity is not a JSON number'},
    'ssim':{'window':11,'sigma':1.5,'K1':.01,'K2':.03,'moments':'population','channels':'mean of RGB channels','boundary':'valid; no padding','scale':'original resolution; no downsampling','mask':'only windows wholly inside included pixels'},
    'luma':{'weights':[.2126,.7152,.0722],'domain':'weighted encoded RGB, not physical luminance'},
    'chroma':{'components':['(B-Y)/1.8556','(R-Y)/1.5748'],'aggregation':'mean absolute component difference'},
    'edge':{'operator':'forward differences in x/y of encoded luma','aggregation':'mean absolute difference of signed gradients','mask':'both endpoints included'},
    'highResidualThreshold':.1,'lowCoverageAlphaThreshold':.5,
    'regions':'4x4 image grid; every region retained, including empty masked regions',
    'maskRasterization':'pixel centers at (x+.5)/width,(y+.5)/height; half-open normalized rectangles',
}


def included_mask(width,height,masks):
    if not 1<=width<=1024 or not 1<=height<=1024:
        raise ValueError('Spatial metric dimensions outside 1..1024')
    included=np.ones((height,width),bool);x=(np.arange(width)+.5)/width;y=(np.arange(height)+.5)/height
    for mask in masks:
        left,top,w,h=(mask[k] for k in ('x','y','width','height'))
        if any(not math.isfinite(v) for v in (left,top,w,h)) or min(left,top)<0 or min(w,h)<=0 or left+w>1 or top+h>1:
            raise ValueError('Mask outside normalized source image')
        included &= ~((x[None,:]>=left)&(x[None,:]<left+w)&(y[:,None]>=top)&(y[:,None]<top+h))
    return included


def camera_matrices(camera):
    if camera['model']!='PINHOLE':raise ValueError('No implicit camera model conversion')
    r=np.asarray(camera['worldToCameraR'],np.float64);t=np.asarray(camera['worldToCameraT'],np.float64);c=np.asarray(camera['center'],np.float64);p=np.asarray(camera['params'],np.float64)
    if r.shape!=(3,3) or t.shape!=(3,) or c.shape!=(3,) or p.shape!=(4,) or not all(np.isfinite(a).all() for a in (r,t,c,p)):
        raise ValueError('Invalid finite PINHOLE camera shape')
    if not np.allclose(r@r.T,np.eye(3),atol=1e-5,rtol=0) or abs(np.linalg.det(r)-1)>1e-5 or not np.allclose(c,-r.T@t,atol=1e-5,rtol=1e-5) or min(p[:2])<=0:
        raise ValueError('Camera handedness, rigid transform or center is inconsistent')
    k=np.array([[p[0],0,p[2]],[0,p[1],p[3]],[0,0,1]],np.float64);v=np.eye(4,dtype=np.float64);v[:3,:3]=r;v[:3,3]=t
    return k,v


def project(camera,points):
    k,v=camera_matrices(camera);points=np.asarray(points,np.float64)
    if points.ndim!=2 or points.shape[1]!=3 or not np.isfinite(points).all():raise ValueError('Invalid world points')
    local=points@v[:3,:3].T+v[:3,3];positive=local[:,2]>0;xy=np.full((len(points),2),np.nan)
    pixels=local[positive]@k.T;xy[positive]=pixels[:,:2]/pixels[:,2,None]
    return xy,positive


def unproject(camera,pixels,depths):
    k,v=camera_matrices(camera);pixels=np.asarray(pixels,np.float64);depths=np.asarray(depths,np.float64)
    if pixels.ndim!=2 or pixels.shape[1]!=2 or depths.shape!=(len(pixels),) or not np.isfinite(pixels).all() or not np.isfinite(depths).all() or np.any(depths<=0):
        raise ValueError('Unprojection needs finite pixels and positive camera-Z depths')
    local=np.column_stack([pixels,np.ones(len(pixels))])@np.linalg.inv(k).T*depths[:,None]
    return (local-v[:3,3])@v[:3,:3]


def _blur_valid(a):
    if min(a.shape[:2])<11:return np.empty((0,0,*a.shape[2:]),np.float64)
    weights=np.exp(-np.arange(-5,6,dtype=np.float64)**2/(2*1.5**2));weights/=weights.sum()
    horizontal=sum(w*a[:,i:a.shape[1]-10+i,...] for i,w in enumerate(weights))
    return sum(w*horizontal[i:a.shape[0]-10+i,...] for i,w in enumerate(weights))


def ssim_map(a,b):
    ma,mb=_blur_valid(a),_blur_valid(b)
    va=np.maximum(0,_blur_valid(a*a)-ma*ma);vb=np.maximum(0,_blur_valid(b*b)-mb*mb);cov=_blur_valid(a*b)-ma*mb
    return (((2*ma*mb+.01**2)*(2*cov+.03**2))/((ma*ma+mb*mb+.01**2)*(va+vb+.03**2))).mean(axis=2)


def _windows_inside(mask):
    if min(mask.shape)<11:return np.empty((0,0),bool)
    return np.lib.stride_tricks.sliding_window_view(mask,(11,11)).all(axis=(-1,-2))


def metric_region(a,b,mask,ssim=None):
    count=int(mask.sum())
    if not count:
        return {'status':'unavailable','reason':'No included pixels','pixelCount':0,'mse':None,'psnrDb':None,'perfect':False,'ssim':None,'ssimWindowCount':0,'mae':None,'p95Residual':None,'maxResidual':None,'highResidualFraction':None,'lumaMae':None,'chromaMae':None,'edgeMae':None,'edgeCount':0}
    delta=a-b;residual=np.abs(delta).mean(axis=2);mse=float(np.mean(delta[mask]**2));lum_a=a@np.array([.2126,.7152,.0722]);lum_b=b@np.array([.2126,.7152,.0722]);lum_delta=lum_a-lum_b
    chroma=np.stack([(delta[:,:,2]-lum_delta)/1.8556,(delta[:,:,0]-lum_delta)/1.5748],axis=2)
    xmask=mask[:,:-1]&mask[:,1:];ymask=mask[:-1,:]&mask[1:,:]
    edges=np.concatenate([np.abs(np.diff(lum_delta,axis=1))[xmask],np.abs(np.diff(lum_delta,axis=0))[ymask]])
    smap=ssim_map(a,b) if ssim is None else ssim;inside=_windows_inside(mask);values=residual[mask]
    return {'status':'measured','reason':None,'pixelCount':count,'mse':mse,'psnrDb':-10*math.log10(mse) if mse else None,'perfect':mse==0,'ssim':float(smap[inside].mean()) if inside.any() else None,'ssimWindowCount':int(inside.sum()),'mae':float(values.mean()),'p95Residual':float(np.quantile(values,.95)),'maxResidual':float(values.max()),'highResidualFraction':float((values>METRIC_SPEC['highResidualThreshold']).mean()),'lumaMae':float(np.abs(lum_delta[mask]).mean()),'chromaMae':float(np.abs(chroma[mask]).mean()),'edgeMae':float(edges.mean()) if len(edges) else None,'edgeCount':len(edges)}


def measure_images(source,prediction,masks,grid=4):
    a=np.asarray(source);b=np.asarray(prediction)
    if a.dtype!=np.uint8 or b.dtype!=np.uint8 or a.shape!=b.shape or a.ndim!=3 or a.shape[2]!=3 or grid!=4:
        raise ValueError('Metrics require pixel-aligned uint8 RGB and fixed4x4 regions')
    h,w=a.shape[:2];included=included_mask(w,h,masks);a=a.astype(np.float64)/255;b=b.astype(np.float64)/255;ssim=ssim_map(a,b)
    all_pixels=np.ones((h,w),bool);regions=[]
    for iy in range(grid):
        for ix in range(grid):
            x0,x1=ix*w//grid,(ix+1)*w//grid;y0,y1=iy*h//grid,(iy+1)*h//grid
            region=np.zeros((h,w),bool);region[y0:y1,x0:x1]=True
            regions.append({'id':f'{ix}:{iy}','boundsPixels':[x0,y0,x1-x0,y1-y0],'unmasked':metric_region(a,b,region,ssim),'included':metric_region(a,b,region&included,ssim)})
    return {'unmasked':metric_region(a,b,all_pixels,ssim),'included':metric_region(a,b,included,ssim),'excluded':metric_region(a,b,~included,ssim),'regions':regions},np.abs(a-b).mean(axis=2),included


def localize_residual(camera,residual,included,depth,alpha,cell_size):
    """Model-depth association, not a new independent geometry measurement.

    Aggregate every included high-residual pixel; per-cell counts retain density.
    Unsupported alpha/depth is counted separately, never projected to invented3D.
    """
    h,w=residual.shape
    if depth.shape!=(h,w) or alpha.shape!=(h,w) or not np.isfinite(depth).all() or not np.isfinite(alpha).all() or np.any((alpha<0)|(alpha>1)) or not math.isfinite(cell_size) or cell_size<=0:
        raise ValueError('Invalid model depth/alpha or localization cell scale')
    high=included&(residual>METRIC_SPEC['highResidualThreshold']);supported=(alpha>=METRIC_SPEC['lowCoverageAlphaThreshold'])&(depth>0)
    yy,xx=np.nonzero(high&supported)
    if len(xx):
        world=unproject(camera,np.column_stack([xx+.5,yy+.5]),depth[yy,xx]);keys=np.floor(world/cell_size).astype(np.int64)
        unique,inverse,counts=np.unique(keys,axis=0,return_inverse=True,return_counts=True);sums=np.bincount(inverse,weights=residual[yy,xx]);maxima=np.zeros(len(unique));np.maximum.at(maxima,inverse,residual[yy,xx])
        if len(unique)>20000:raise ValueError('Residual localization exceeds20000cells; no silent truncation')
        cells=[{'key':[int(x) for x in key],'count':int(count),'residualMean':float(total/count),'residualMax':float(maximum),'center':((key+.5)*cell_size).tolist()} for key,count,total,maximum in zip(unique,counts,sums,maxima)]
    else:cells=[]
    return {'method':'model-depth-voxel-association/v1','cellSizeRelativeUnits':cell_size,'includedPixels':int(included.sum()),'highResidualPixels':int(high.sum()),'unsupportedHighResidualPixels':int((high&~supported).sum()),'lowCoveragePixels':int((included&~supported).sum()),'cells':cells,'limitations':['3D associations use this tested Gaussian model expected camera-Z depth; they are conditional hypotheses, not independent surface correspondences.','View-dependent appearance, visibility, calibration error, motion and illumination can all cause persistent residuals.','Voxel boundaries can split one physical region; transparent layers and expected-depth blends can associate unrelated surfaces.']}


COVERAGE_LIMITATIONS = [
    'Coverage uses TRAIN camera centers and viewing directions only; held-out pixels are not inputs.',
    'Hull class is the 2D convex hull of TRAIN PCA scores; extra-arc photometry is abstained.',
    'Elevation diversity is descriptive; low elevation does not by itself abstain photometry.',
    'Insufficient parallax abstains geometry and photometry for every view.',
]
NEAR_HULL_LIMIT = .10
ANGULAR_EXTRA_DEG = 25.
PARALLAX_RATIO = .05
BASELINE_MIN = 1e-8
HULL_INSIDE = -1e-12
NEEDLE_ANISO = 100.
NEEDLE_ALIGN_DEG = 10.
DEPTH_REL_OK = .15
SUPPORT_ALPHA = .5


def viewing_direction(camera):
    camera_matrices(camera)
    return np.asarray(camera['worldToCameraR'], np.float64)[2].copy()


def pairwise_baseline(centers):
    centers = np.asarray(centers, np.float64)
    if centers.ndim != 2 or centers.shape[1] != 3 or len(centers) < 2 or not np.isfinite(centers).all():
        raise ValueError('UNKNOWN: TRAIN camera centers are insufficient for a baseline')
    delta = centers[:, None, :] - centers[None, :, :]
    return float(np.linalg.norm(delta, axis=2).max())


def optical_axis_focus(centers, directions):
    centers = np.asarray(centers, np.float64); directions = np.asarray(directions, np.float64)
    if centers.shape != directions.shape or centers.ndim != 2 or centers.shape[1] != 3 or not np.isfinite(centers).all() or not np.isfinite(directions).all():
        raise ValueError('UNKNOWN: TRAIN optical-axis focus requires finite centers and viewing directions')
    norms = np.linalg.norm(directions, axis=1)
    if np.any(norms <= 0): raise ValueError('UNKNOWN: TRAIN viewing direction is degenerate')
    directions = directions / norms[:, None]
    projectors = np.eye(3)[None] - directions[:, :, None] * directions[:, None, :]
    focus = np.linalg.lstsq(projectors.sum(0), np.einsum('nij,nj->i', projectors, centers), rcond=1e-8)[0]
    if not np.isfinite(focus).all(): raise ValueError('UNKNOWN: TRAIN optical-axis focus is non-finite')
    return focus


def scene_scale(centers, focus):
    centers = np.asarray(centers, np.float64); focus = np.asarray(focus, np.float64)
    if centers.ndim != 2 or centers.shape[1] != 3 or focus.shape != (3,) or not np.isfinite(centers).all() or not np.isfinite(focus).all():
        raise ValueError('UNKNOWN: scene scale requires finite TRAIN centers and focus')
    radii = np.linalg.norm(centers - focus[None], axis=1)
    scale = float(np.median(radii)) if len(radii) else 1e-3
    if not math.isfinite(scale): raise ValueError('UNKNOWN: scene scale is non-finite')
    return max(scale, 1e-3)


def cross2(o, a, b):
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])


def monotone_chain(points):
    pts = sorted(set((float(x), float(y)) for x, y in points))
    if len(pts) <= 2: return pts
    lower, upper = [], []
    for p in pts:
        while len(lower) >= 2 and cross2(lower[-2], lower[-1], p) <= 0: lower.pop()
        lower.append(p)
    for p in reversed(pts):
        while len(upper) >= 2 and cross2(upper[-2], upper[-1], p) <= 0: upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


def point_in_hull(point, hull):
    if len(hull) < 3: return False
    x, y = float(point[0]), float(point[1])
    for i, origin in enumerate(hull):
        if cross2(origin, hull[(i + 1) % len(hull)], (x, y)) < HULL_INSIDE: return False
    return True


def segment_distance(point, a, b):
    p = np.asarray(point, np.float64); start = np.asarray(a, np.float64); end = np.asarray(b, np.float64)
    edge = end - start; denom = float(edge @ edge)
    t = 0. if denom == 0 else float(np.clip((p - start) @ edge / denom, 0, 1))
    return float(np.linalg.norm(p - (start + t * edge)))


def hull_distance(point, hull):
    if point_in_hull(point, hull): return 0.
    if len(hull) == 1: return float(math.hypot(point[0] - hull[0][0], point[1] - hull[0][1]))
    if len(hull) == 2: return segment_distance(point, hull[0], hull[1])
    return min(segment_distance(point, hull[i], hull[(i + 1) % len(hull)]) for i in range(len(hull)))


def coverage_class(d_hull, baseline, min_angle_deg, insufficient):
    if insufficient: return 'insufficient'
    if d_hull == 0: hull_class = 'in-hull'
    else:
        ratio = d_hull / baseline
        hull_class = 'near-hull' if ratio <= NEAR_HULL_LIMIT else 'extra-arc'
    if hull_class != 'extra-arc' and min_angle_deg > ANGULAR_EXTRA_DEG: return 'extra-arc'
    return hull_class


def compute_coverage(frames):
    """TRAIN-center PCA hull, angular promotion, elevation diversity. No scipy."""
    if not isinstance(frames, list) or not 4 <= len(frames) <= 16:
        raise ValueError('Coverage requires the frozen dataset frame set')
    rows = []
    for frame in frames:
        if not isinstance(frame, dict) or frame.get('split') not in ('train', 'validation', 'held-out'):
            raise ValueError('Coverage frame must carry a frozen split')
        frame_id = frame.get('frameId')
        if not isinstance(frame_id, str) or not frame_id.strip(): raise ValueError('Coverage frame identity is missing')
        camera = frame['camera']; camera_matrices(camera)
        rows.append({'frameId': frame_id, 'split': frame['split'], 'center': np.asarray(camera['center'], np.float64), 'direction': viewing_direction(camera)})
    if len({row['frameId'] for row in rows}) != len(rows): raise ValueError('Coverage repeated a frame identity')
    train = [row for row in rows if row['split'] == 'train']
    if len(train) < 3: raise ValueError('UNKNOWN: coverage requires at least three TRAIN cameras')
    centers = np.stack([row['center'] for row in train]); directions = np.stack([row['direction'] for row in train])
    baseline = pairwise_baseline(centers)
    if not math.isfinite(baseline) or baseline <= BASELINE_MIN:
        raise ValueError('UNKNOWN: TRAIN baseline is insufficient for coverage')
    mean = centers.mean(axis=0); centered = centers - mean
    _, singular, vt = np.linalg.svd(centered, full_matrices=False)
    singular = np.pad(singular.astype(np.float64), (0, max(0, 3 - len(singular))))[:3]
    axes = vt.T
    if axes.shape[1] < 2: raise ValueError('UNKNOWN: TRAIN PCA cannot form a coverage plane')
    insufficient = bool(singular[1] < PARALLAX_RATIO * baseline)
    def project2(point): return ((np.asarray(point, np.float64) - mean) @ axes[:, :2]).astype(np.float64)
    hull = monotone_chain(project2(centers))
    if len(hull) < 3:
        if not insufficient: raise ValueError('UNKNOWN: TRAIN hull is degenerate')
        pts = np.stack([project2(c) for c in centers]); lo, hi = pts.min(0) - 1e-9, pts.max(0) + 1e-9
        hull = monotone_chain([(lo[0], lo[1]), (hi[0], lo[1]), (hi[0], hi[1]), (lo[0], hi[1])])
        if len(hull) < 3: raise ValueError('UNKNOWN: insufficient-parallax hull fallback is degenerate')
    focus = optical_axis_focus(centers, directions); scale = scene_scale(centers, focus)
    plane_normal = axes[:, 2] if axes.shape[1] > 2 else np.cross(axes[:, 0], axes[:, 1])
    plane_norm = float(np.linalg.norm(plane_normal))
    if plane_norm <= 0: raise ValueError('UNKNOWN: TRAIN PCA plane is degenerate')
    plane_normal = plane_normal / plane_norm
    elevations = []
    for center in centers:
        vector = center - focus; length = float(np.linalg.norm(vector))
        elevations.append(0. if length <= 1e-15 else math.degrees(math.asin(float(np.clip(abs(vector @ plane_normal) / length, 0, 1)))))
    diversity = float(max(elevations) - min(elevations)) if elevations else 0.
    train_dirs = directions / np.linalg.norm(directions, axis=1, keepdims=True)
    per_frame = []
    for row in rows:
        projected = project2(row['center']); distance = hull_distance(projected, hull)
        direction = row['direction'] / np.linalg.norm(row['direction'])
        dots = np.clip(train_dirs @ direction, -1, 1)
        min_angle = float(np.degrees(np.arccos(dots)).min())
        ratio = 0. if distance == 0 else float(distance / baseline)
        klass = coverage_class(distance, baseline, min_angle, insufficient)
        per_frame.append({'frameId': row['frameId'], 'split': row['split'], 'coverageClass': klass, 'dHullOverB': ratio, 'minAngleDegToTrain': min_angle})
    return {
        'schema': 'forensic-spatial-coverage/v2', 'sceneScale': float(scale), 'baseline': float(baseline),
        'focus': [float(v) for v in focus], 'pcaSingularValues': [float(v) for v in singular],
        'trainHull': [[float(x), float(y)] for x, y in hull], 'elevationDiversity': diversity,
        'perFrame': per_frame, 'limitations': list(COVERAGE_LIMITATIONS),
    }


def floater_fraction(means, train_centers, focus, scale):
    means = np.asarray(means, np.float64); centers = np.asarray(train_centers, np.float64); focus = np.asarray(focus, np.float64)
    if means.ndim != 2 or means.shape[1] != 3 or centers.ndim != 2 or centers.shape[1] != 3 or focus.shape != (3,) or not math.isfinite(scale) or scale <= 0:
        raise ValueError('Invalid floater AABB inputs')
    if not np.isfinite(means).all() or not np.isfinite(centers).all() or not np.isfinite(focus).all() or not len(centers):
        raise ValueError('Non-finite or empty floater AABB inputs')
    if not len(means): return 0.
    pts = np.vstack([centers, focus[None]]); lo, hi = pts.min(0) - .5 * scale, pts.max(0) + .5 * scale
    return float(np.any((means < lo) | (means > hi), axis=1).mean())


def supported_fraction(alpha, depth, included):
    alpha = np.asarray(alpha, np.float64); depth = np.asarray(depth, np.float64); included = np.asarray(included, bool)
    if alpha.shape != depth.shape or alpha.shape != included.shape or alpha.ndim != 2:
        raise ValueError('Support maps must share one 2D shape')
    if np.any((alpha < 0) | (alpha > 1)) or not np.isfinite(alpha).all() or not np.isfinite(depth).all():
        raise ValueError('Invalid alpha/depth for support')
    if not included.any(): return 0.
    supported = included & (alpha >= SUPPORT_ALPHA) & (depth > 0)
    return float(supported.mean() / included.mean())


def _four_neighbor_relgrads(depth, supported):
    depth = np.asarray(depth, np.float64); supported = np.asarray(supported, bool)
    if depth.shape != supported.shape or depth.ndim != 2: raise ValueError('Depth and support must be the same 2D shape')
    if not np.isfinite(depth).all(): raise ValueError('Depth must be finite')
    height, width = depth.shape
    pair_values = []; pixel_max = np.full(depth.shape, -1., np.float64)
    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        py = slice(max(0, -dy), height - max(0, dy)); px = slice(max(0, -dx), width - max(0, dx))
        ny = slice(max(0, dy), height - max(0, -dy)); nx = slice(max(0, dx), width - max(0, -dx))
        keep = supported[py, px]
        if not keep.any(): continue
        rel = np.abs(depth[ny, nx] - depth[py, px]) / np.maximum(depth[py, px], 1e-6)
        pair_values.append(rel[keep]); pixel_max[py, px] = np.where(keep, np.maximum(pixel_max[py, px], rel), pixel_max[py, px])
    return pair_values, pixel_max


def depth_rel_grad_mean(depth, supported):
    pairs, _ = _four_neighbor_relgrads(depth, supported)
    if not pairs: return 0.
    values = np.concatenate(pairs)
    return 0. if not len(values) else float(values.mean())


def depth_rel_grad_p80_ok(depth, supported):
    supported = np.asarray(supported, bool)
    if not supported.any(): return 0.
    _, pixel_max = _four_neighbor_relgrads(depth, supported)
    return float(np.mean(pixel_max[supported] < DEPTH_REL_OK))


def multi_view_mean_fraction(means, cameras, sizes):
    means = np.asarray(means, np.float64)
    if means.ndim != 2 or means.shape[1] != 3 or not np.isfinite(means).all(): raise ValueError('Invalid Gaussian means')
    if not isinstance(cameras, (list, tuple)) or not isinstance(sizes, (list, tuple)) or len(cameras) != len(sizes):
        raise ValueError('multi-view fraction needs TRAIN cameras and sizes together')
    if not len(means): return 0.
    counts = np.zeros(len(means), np.int32)
    for camera, size in zip(cameras, sizes):
        if not isinstance(size, (list, tuple)) or len(size) != 2: raise ValueError('Invalid TRAIN view size')
        width, height = size
        if type(width) is not int or type(height) is not int or width < 1 or height < 1: raise ValueError('Invalid TRAIN view size')
        xy, positive = project(camera, means)
        inside = positive & np.isfinite(xy).all(1) & (xy[:, 0] >= 0) & (xy[:, 0] < width) & (xy[:, 1] >= 0) & (xy[:, 1] < height)
        counts += inside
    return float((counts >= 2).mean())


def _quat_wxyz_to_R(quats):
    quats = np.asarray(quats, np.float64)
    if quats.ndim != 2 or quats.shape[1] != 4 or not np.isfinite(quats).all(): raise ValueError('Invalid wxyz rotations')
    norms = np.linalg.norm(quats, axis=1, keepdims=True)
    if np.any(norms <= 0): raise ValueError('Degenerate Gaussian quaternion')
    q = quats / norms; w, x, y, z = q[:, 0], q[:, 1], q[:, 2], q[:, 3]
    r = np.empty((len(q), 3, 3), np.float64)
    r[:, 0, 0] = 1 - 2 * (y * y + z * z); r[:, 0, 1] = 2 * (x * y - z * w); r[:, 0, 2] = 2 * (x * z + y * w)
    r[:, 1, 0] = 2 * (x * y + z * w); r[:, 1, 1] = 1 - 2 * (x * x + z * z); r[:, 1, 2] = 2 * (y * z - x * w)
    r[:, 2, 0] = 2 * (x * z - y * w); r[:, 2, 1] = 2 * (y * z + x * w); r[:, 2, 2] = 1 - 2 * (x * x + y * y)
    return r


def needle_ray_fraction(scales, rotations, train_directions):
    scales = np.asarray(scales, np.float64); rotations = np.asarray(rotations, np.float64); directions = np.asarray(train_directions, np.float64)
    if scales.ndim != 2 or scales.shape[1] != 3 or rotations.shape != (len(scales), 4) or directions.ndim != 2 or directions.shape[1] != 3 or not len(directions):
        raise ValueError('Invalid needle-ray inputs')
    if np.any(scales < 0) or not np.isfinite(scales).all() or not np.isfinite(directions).all(): raise ValueError('Non-finite needle-ray inputs')
    if not len(scales): return 0.
    norms = np.linalg.norm(directions, axis=1)
    if np.any(norms <= 0): raise ValueError('Degenerate TRAIN viewing ray')
    directions = directions / norms[:, None]
    matrices = _quat_wxyz_to_R(rotations)
    axis_index = np.argmax(scales, axis=1)
    axes = matrices[np.arange(len(scales)), :, axis_index]
    axis_norm = np.linalg.norm(axes, axis=1, keepdims=True)
    axes = np.divide(axes, axis_norm, out=np.zeros_like(axes), where=axis_norm > 0)
    min_s = scales.min(axis=1); max_s = scales.max(axis=1)
    aniso = np.zeros(len(scales), bool); positive = min_s > 0
    aniso[positive] = (max_s[positive] / min_s[positive]) > NEEDLE_ANISO
    aniso[~positive] = max_s[~positive] > 0
    dots = np.clip(np.abs(axes @ directions.T), 0, 1)
    aligned = np.degrees(np.arccos(dots.max(axis=1))) <= NEEDLE_ALIGN_DEG
    return float((aniso & aligned).mean())
