# Physical sunset method v1

This module is a new, deterministic model. `sunset.ts` and `sunset-input.ts`
remain the `ecmwf-spatial-2026-10` evaluation baseline. T09 selected the current
brightness normalization, first two level cutoffs and opportunity-cell threshold
using only the frozen Eye2Sky calibration subset. The upper two level cutoffs,
geometry, optical and integration parameters retain their documented engineering
values; the labels do not cover observed strengths 3 or 4. Independent labels
and outcomes were excluded from this parameter selection.
`parameters.ts` is the complete T09 calibration entry: supply a full object,
new `parameterVersion`, `calibration="calibrated"` and `calibrationReference`.
The returned parameter hash also identifies the exact values.

## Sources actually read

- [Sunsetbot theory](https://sunsetbot.top/halo/posts/2026/huo-shao-yun-yu-bao-jiao-cheng-zhang-jie-yi/),
  §1.2 and §1.3. The original formula images were viewed: image5 (spherical
  Earth/cloud tangent geometry), image170/172 (Beer–Lambert line integral),
  image220 (`beta_R=C_R rho/lambda^4`), image256 (exponential aerosol profile),
  image264 (`AOD=beta_0 H_A`). These are theory references, not an implementation
  of the author's unavailable online vividness formula.
- [Sunsetbot operations](https://sunsetbot.top/halo/posts/2026/huo-shao-yun-yu-bao-jiao-cheng-zhang-jie-si/),
  cloud cross sections, illumination boundaries and time evolution.
- [NASA Deep Blue](https://earth.gsfc.nasa.gov/climate/data/deep-blue/science),
  column AOD and `tau(lambda)=tau(550)*(lambda/550)^(-alpha)`.
- [NASA Dark Target ATBD](https://darktarget.gsfc.nasa.gov/atbd-aerosol-optics-and-retrieval-strategy),
  §2.1, approximate aerosol scale heights of 2–3 km. The chosen 2 km and alpha
  1.3 are explicit assumptions, not observed vertical structure or a fitted value.
- [ECMWF height conversion](https://confluence.ecmwf.int/pages/viewpage.action?pageId=226496389),
  `h_geometric=R*Z_geopotential/(R-Z_geopotential)`. Both heights are MSL.

The web reader could not fetch Sunsetbot; the original HTML and the six original
images were retrieved directly. A NOAA standard-atmosphere PDF exceeded the web
reader's length limit; ECMWF's explicit height formula is used instead.

## Geometry, field support and units

Positions and lengths are metres in a spherical Earth Cartesian frame. A
pressure layer is located by iterating its actual geometric height field with
the observer's sky ray. The observer's MSL elevation is explicit or obtained
from the cloud field's consistent grid elevation. Layers below that ground are
excluded. Invalid/inverted/missing heights never become a representative height.
Straight parallel solar rays and receiver-to-observer rays are integrated
separately. Exact sphere intersections handle curvature and geometric shadow;
terrain from supported grid elevations also blocks rays. Refraction, solar disc,
buildings and subgrid terrain are omitted (A01).

Cloud/HGT must share source/provider/dataset/model/run, pressure, actual grid,
point, temporal semantics, valid time and original interval. A model/run family
is selected once for each frame and never patched with another run at a missing
point. Latest-composite provenance remains explicitly composite, and an
unavailable run identity remains unknown (A12). Cloud and aerosol fields
interpolate within their respective native-grid convex hulls. Unknown native
cells retain their reported reference grid and `nativeCellStatus`.
Each field builds a deterministic 2D Delaunay triangulation
in gnomonic coordinates, preserving great-circle triangle edges. Linear
barycentric interpolation uses contributing vertices within
`maximumInterpolationKm` in the projected plane. The 650 km default accommodates
the 30° spacing on the 1,100 km outer ring and GFS/CAMS coordinate snapping.
Queries outside the hull, vertices beyond the distance limit, and missing layer
heights are reported separately (A03, A11).

Instantaneous weather is held only over its declared output step, cut at the next
sample; interval statistics retain their full original interval/value. Geometry
uses midpoint quadrature at most five minutes wide by default and splits at
every input weather support boundary. This is finer geometry, not finer weather.
The entire configured -65/+50-minute window is evaluated, including missing
weather portions outside the request. Adjacent-day twilight cycles and all
`SolarEvents.occurrences` are preserved. Source freshness and significant
comparisons affect the exact physical component; old/conflicting values are
traceable but do not become a known optical path.

## Optics and explicit approximations

For each band (450/550/650 nm): `tau=int beta(s) ds`, `T=exp(-tau)`.
`beta_R=beta_R550*(550/lambda)^4*exp(-h/H_R)` is in m^-1. The sea-level
coefficient is 1.2e-5 m^-1 and molecular scale height 8000 m. Sunsetbot’s original inline coefficient is 0.012 km^-1, converted here to 1.2e-5 m^-1. This uses a standard
exponential molecular atmosphere, not a retrieved temperature/density profile.
The finite top at 80 km omits the remaining molecular tail (A06/A08).

`beta_A550=AOD550*exp(-(h-ground)/H_A)/(H_A*(1-exp(-(top-ground)/H_A)))`.
The normalization preserves the original dimensionless column AOD over the
modelled column. The assumed column bottom is interpolated cloud-grid ground;
the actual aerosol vertical profile is unavailable. The 20 km top truncates the
tail, and wavelength dependence uses the configured Ångström exponent (A07).
Outside actual spatial support the aerosol component stays unknown, while the
independent molecular integral remains available.

Cloud fraction is **not** optical thickness. Conditional cloudy-volume
extinction `b_c` (m^-1) and along-ray decorrelation length `L` (m) are independent
parameters. For a cell with fraction `f`, the effective grey ensemble coefficient
is `-ln(1-f+f*exp(-b_c L))/L`. This is a self-built stochastic volume proxy,
explicitly versioned and calibratable (A05). Pressure-cell boundaries are
neighbouring actual height midpoints, lower-bounded by ground and upper-bounded
by the configured 18 km cloud top. Missing neighbours leave the boundary unknown.
The upper cell extends to the configured top; it does not claim actual cloud
base/thickness observations (A04). The contiguous source pressure cell at each
ray endpoint is treated as one emitting boundary volume: at most one configured
correlation length is excluded from self-extinction. Any longer same-layer path
or later re-entry still attenuates (A05).

Relative single-scattered radiance is
`f*(1-exp(-b_c*cellThickness))*SSA*T_sun*T_view`.
The three incident bands have equal energy. Isotropic grey single scattering,
no multiple scattering, no ozone/water-vapour absorption and no camera/visual
response are explicit approximations (A08). Surface horizontal radiation is
not cloud-bottom incident irradiance, and 3/6-hour means are not twilight samples;
it is not used as a false cloud-colour multiplier (A10).

## Aggregation and decision output

A layer's condition score is
`max(0,(red-blue)/red)*(1-exp(-red/brightnessReference))`. Thus red-but-dark
paths do not score highly. Same-line layers combine as `1-product(1-q_layer)`;
this is a self-built monotonic condition index, not spectral radiance addition
or a probability. Known contributions survive missing layers, but the cell's
state stays unknown/partial. Missing contributions have a zero *lower bound*;
they are not observed zero cloud or the lowest grade.

Sky cells cover 2*pi sr, weighted by `dAz*(sin(elHigh)-sin(elLow))`. Midpoints
are equal-solid-angle midpoints. Complete cell area defines coverage. Frame
and full-window conditions must meet `minimumCoverage`; unknown cells are never
renormalized away. Full-window score is the time-weighted area mean multiplied
by `0.5+0.5*min(1,activeMinutes/persistenceReferenceMinutes)`. The five engineering
thresholds, area/time measure, active extent and local peak are all retained.
This prevents one bright point or a brief selected frame replacing persistence
or spatial extent. Scores are not probabilities. T09 must evaluate the chosen
rules against calibration cases before asserting quantitative skill (A09).

Actual active frames form windows. `now` projects future/ongoing/past and remaining
time without changing IDs or original bounds. Remaining strength and extent
are recomputed from remaining frames so a past peak cannot promote waiting. Risk gates use T04
`qualifyEvidenceWindow`, including T02A's one-hour precipitation criterion.
3/6-hour totals are never averaged into hourly rain. A post-sunset active window
is still actionable; expired windows are records. Wording follows these exact
windows and actual directions and does not add another decision model.

Each approximation is returned with its stable ID and references. Input, method,
model, full parameters, original weather samples/grid metadata, support columns,
full geometry sequence and local/overall results are retained for T09 and audit.
T08 should build a separate traceable prompt summary, not send this complete
physical record directly to a model.

An exact solid-Earth shadow terminates an unilluminated path before optical integration: its combined transmission is zero and uncomputed optical terms are null. This does not describe a zero molecular atmosphere.

The complete parameter object defines the expected pressure layers. An input plan with fewer layers leaves the missing required layers unknown; it cannot silently expand the remaining cells into complete coverage. To evaluate a different explicit layer discretization, callers must supply a complete versioned parameter object with that layer set.

The default evaluation window spans -65/+50 minutes relative to SunCalc sunset.
The frozen observation window uses Astral -60/+45 minutes with
its own observer height. Evaluation compares the same actual supported interval
and records any changes to the before/after parameters. `evaluationRanges` and
every frame retain the exact returned bounds. Missing weather within those
bounds remains unknown.
