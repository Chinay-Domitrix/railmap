# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

"""Join TIGER/Line water and county boundaries, retaining a generalized outer context."""

import json
import sys

import shapefile
import shapely as g
from fetch import DC_WATER, RAW, WATER
from shapely.geometry import shape

OUT = RAW.parents[1] / "public/zones"
if "--dc" in sys.argv:
    zone, codes, region = "dc", DC_WATER, g.box(-79.5, 36.9, -74.5, 41)
else:
    zone, codes, region = "ny", WATER, g.box(-78.5, 37.8, -68.6, 44)


def rows(name):
    """Yield attributes and Shapely geometry for features whose bounds meet the region."""
    with shapefile.Reader(str(RAW / (name + ".zip"))) as r:
        for item in r.iterShapeRecords(bbox=region.bounds):
            geometry = item.shape
            if geometry is None:
                continue
            yield item.record, shape(geometry.__geo_interface__)


def points(ring):
    """Serialize a closed ring in longitude, latitude order at the rail data precision."""
    return [[round(x, 5), round(y, 5)] for x, y in ring.coords]


# Avoid overlaying coarse land on the detailed counties. Otherwise it would
# fill narrow channels that the county water polygons cut out below.
coarse = g.union_all(
    [geom for rec, geom in rows("county") if rec.GEOID not in codes]
).intersection(region)
counties = [geom for rec, geom in rows("counties") if rec.GEOID in codes]
print("Detailed land", len(counties), flush=True)
assert len(counties) == len(codes)
# Census AWATER is in square metres. Keep smaller features for the two
# listed feature classes. Shapely's degree-based area is used only later.
water = []
for code in codes:
    water += [
        geo
        for rec, geo in rows(code)
        if rec.AWATER >= 90000 or rec.MTFCC in ("H3010", "H2053") and rec.AWATER > 25000
    ]
print("Waterbodies", len(water), flush=True)
land = g.union_all(counties).difference(g.union_all(water))
inner = land.simplify(0.00032)
# A common outer coast is shared by the overview and close-up levels.
all_land = g.union_all([inner, coarse.simplify(0.0015)])


def render(tol, cutoff):
    """Serialize land as polygons, each with an outer ring followed by holes.

    tol is in degrees and cutoff in square degrees. Cartography uses the
    outer ring for culling and SVG even-odd fill to expose inland water.
    """
    result = []
    for p in g.get_parts(all_land):
        if p.area < cutoff or p.geom_type != "Polygon":
            continue
        poly = p.simplify(tol)
        result.append(
            [points(poly.exterior)]
            + [points(h) for h in poly.interiors if g.Polygon(h).area > cutoff]
        )
    return result


(OUT / f"{zone}-coast.json").write_text(
    json.dumps(render(0.00045, 0.000012), separators=(",", ":"))
)
