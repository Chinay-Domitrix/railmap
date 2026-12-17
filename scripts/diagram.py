# SPDX-License-Identifier: AGPL-3.0-only
# See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

"""Compile the NYC diagram from its own presentation coordinates.

The GTFS files remain the source of station identities, memberships and real
coordinates. Each run is a set of services along an octilinear station string.
Coordinates are diagram units, with X increasing east and Y south. TypeScript
divides both by 1,000 for the camera. No geographic projection applies here.

Author shared track once with all relevant service IDs, or give the runs
identical overlapping axes. Split at a branch or terminus. Place approximate
platforms first, then apply the junction adjustments below. The final checks
run after all adjustments and before replacing ny-diagram.json.
"""

import json
from collections import Counter, defaultdict
from pathlib import Path

from shapely import LineString, Point, get_parts, union_all

OUT = Path(__file__).resolve().parents[1] / "public/zones"
rail = json.loads((OUT / "ny-rail.json").read_text())
by_name = defaultdict(list)
by_code = {}
for i, stop in enumerate(rail["stations"]):
    by_name[stop["name"]].append(i)
    for code in stop["codes"]:
        by_code[code] = i
routes = {r["id"]: r for r in rail["routes"]}
stations = {}
segments = []


def run(services, coords, stops="", side="", color=None):
    """Append one centerline and position its stops by distance along it.

    Supply alternating x and y coordinates and pipe-separated stop names.
    Empty fields reserve a space at a bend or branch without adding a station.
    Overlapping services use the same centerline. The compiler sets offsets
    later, when it knows how many stripes fit on the requested sheet.

    For example, "A||B" puts A and B at the ends and leaves the middle
    slot empty. "|B|C" starts at a junction placed by another run.
    An @ prefix selects a subway parent ID where a name could be ambiguous.
    side suggests a compass direction or diagonal label (up or down).
    The first placement owns a shared platform until an explicit adjustment.
    """
    ids = services.split()
    assert all(r in routes for r in ids), ids
    path = LineString(list(zip(coords[::2], coords[1::2])))
    for (x, y), (u, v) in zip(path.coords, list(path.coords)[1:]):
        assert x == u or y == v or abs(abs(x - u) - abs(y - v)) < 0.001, (
            services,
            x,
            y,
            u,
            v,
        )
    segments.append({"routes": ids, "path": list(path.coords), "color": color})
    names = stops.split("|") if stops else []
    for j, name in enumerate(names):
        if not name:
            continue
        if name.startswith("@"):
            i = by_code["subway-" + name[1:]]
        else:
            candidates = [
                i
                for i in by_name[name]
                if any(r in ids for r in rail["stations"][i]["routes"])
            ]
            if not candidates and len(by_name[name]) == 1:
                candidates = by_name[name]
            assert len(candidates) == 1, (name, candidates, ids)
            i = candidates[0]
        pt = path.interpolate(j / max(1, len(names) - 1), normalized=True)
        xy = [round(pt.x, 2), round(pt.y, 2)]
        if i not in stations:
            stations[i] = {
                "xy": xy,
                "side": side,
                "angle": 0
                if len(coords) > 4
                else (90 if coords[0] == coords[2] else 0),
            }
        elif not name.startswith("@"):
            assert stations[i]["xy"] == xy, (name, stations[i]["xy"], xy)


def system(prefix):
    """Make a run helper for a feed, allowing short route numbers below."""

    def draw(codes, coords, stops="", side=""):
        """Expand each code separately so a bundle such as '1 2' stays two services."""
        run(" ".join(prefix + "-" + c for c in codes.split()), coords, stops, side)

    return draw


nj = system("njt")
mn = system("mnr")
li = system("lirr")
pa = system("path")
# Midtown uses a common street grid, oriented along the avenues. Penn lies
# between Eighth and Seventh. Grand Central is on Park, west of Lexington.
# All operators must use the same platform, including through trains.
PENN = (750, 570)
GRAND_CENTRAL = (805, 551)
HARLEM = (805, 474)
PARK_AVENUE = [*HARLEM, 805, 463, 820, 448, 820, 434]

# Metro-North. Leave room between the Hudson and Harlem columns for the names.
mn("1 2 3 4 5", [*GRAND_CENTRAL, *HARLEM], "Grand Central|Harlem–125 St", "e")
mn(
    "1",
    [*PARK_AVENUE, 778, 392, 778, 374, 751, 347, 727, 347, 702, 322],
    "|Yankees-E 153 St|Morris Heights|University Heights|Marble Hill|Spuyten Duyvil",
    "w",
)
mn(
    "1",
    [702, 322, 702, 32],
    "|Riverdale|Ludlow|Yonkers|Glenwood|Greystone|Hastings-on-Hudson|Dobbs Ferry|Ardsley-on-Hudson|Irvington|Tarrytown|Philipse Manor|Scarborough|Ossining|Croton-Harmon|Cortlandt|Peekskill|Manitou|Garrison|Cold Spring|Beacon|New Hamburg|Poughkeepsie",
    "w",
)
mn("2 3 4 5", PARK_AVENUE)
mn(
    "2 3 4 5",
    [820, 434, 820, 320],
    "|Melrose|Tremont|Fordham|Botanical Garden|Williams Bridge|Woodlawn",
    "e",
)
mn(
    "2",
    [820, 320, 820, 28],
    "|Wakefield|Mt Vernon West|Fleetwood|Bronxville|Tuckahoe|Crestwood|Scarsdale|Hartsdale|White Plains|North White Plains|Valhalla|Mt Pleasant|Hawthorne|Pleasantville|Chappaqua|Mt Kisco|Bedford Hills|Katonah|Goldens Bridge|Purdy's|Croton Falls|Brewster|Southeast|Patterson|Pawling|Appalachian Trail|Harlem Valley-Wingdale|Dover Plains|Tenmile River|Wassaic",
    "e",
)
mn("3 4 5", [820, 320, 895, 245, 960, 245], "|Mt Vernon East|Pelham|New Rochelle", "ne")
mn(
    "3 4 5",
    [960, 245, 1155, 245],
    "|Larchmont|Mamaroneck|Harrison|Rye|Port Chester|Greenwich|Cos Cob|Riverside|Old Greenwich|Stamford",
    "up",
)
mn(
    "3 5",
    [1155, 245, 1270, 245],
    "|Noroton Heights|Darien|Rowayton|South Norwalk",
    "up",
)
mn(
    "3",
    [1270, 245, 1300, 245, 1380, 165, 1465, 165],
    "|East Norwalk|Westport|Green's Farms|Southport|Fairfield|Fairfield-Black Rock|Bridgeport",
    "up",
)
mn("3 6", [1465, 165, 1525, 165], "|Stratford", "up")
mn(
    "3",
    [1525, 165, 1700, 165, 1740, 125],
    "|Milford|West Haven|New Haven|New Haven-State St",
    "up",
)
mn(
    "6",
    [1525, 165, 1525, 40],
    "|Derby-Shelton|Ansonia|Seymour|Beacon Falls|Naugatuck|Waterbury",
    "e",
)
mn(
    "4",
    [1155, 245, 1125, 215, 1125, 110],
    "|Glenbrook|Springdale|Talmadge Hill|New Canaan",
    "w",
)
mn(
    "5",
    [1270, 245, 1270, 43],
    "|Merritt 7|Wilton|Cannondale|Branchville|Redding|Bethel|Danbury",
    "e",
)

# NJ Transit west of the Hudson.
nj("2 7 8 10 11 16", [610, 570, *PENN], "Secaucus Junction|Penn Station", "n")
nj("5 6 9 14", [610, 570, 610, 607, 640, 637], "|Hoboken", "e")
# The two Newark approaches meet west of Secaucus. Send the Hoboken
# services out of Broad Street separately, with the NEC crossing between
# junctions. The lower-level north/south platforms sit across this trunk.
nj("2 7 8", [464, 525, 495, 525, 540, 570, 610, 570], "Newark Broad St|", "nw")
nj("2 7 8", [464, 525, 515, 576, 515, 614, 538, 637, 640, 637])
nj(
    "7 8",
    [464, 525, 363, 525, 302, 464],
    "|East Orange|Brick Church|Orange|Highland Avenue|Mountain Station|South Orange|Maplewood|Millburn|Short Hills|Summit",
    "up",
)
nj(
    "7",
    [302, 464, 270, 432, 270, 380, 220, 330, 170, 330],
    "|Chatham|Madison|Convent|Morristown|Morris Plains|Mount Tabor|Denville",
    "w",
)
nj(
    "2 7",
    [170, 330, 110, 330, 45, 265, 45, 190],
    "|Dover|Mount Arlington|Lake Hopatcong|Netcong|Mount Olive|Hackettstown",
    "e",
)
nj(
    "2",
    [464, 525, 422, 483, 422, 350],
    "|Watsessing Avenue|Bloomfield|Glen Ridge|Bay Street|Walnut Street|Watchung Avenue|Upper Montclair|Mountain Avenue|Montclair Heights|Montclair State University",
    "w",
)
nj(
    "2",
    [422, 350, 422, 310, 382, 270, 230, 270, 170, 330],
    "|Little Falls|Wayne–Route 23|Mountain View|Lincoln Park|Towaco|Boonton|Mountain Lakes|",
    "up",
)
nj(
    "8",
    [302, 464, 270, 496, 115, 496, 52, 433, 52, 386],
    "|New Providence|Murray Hill|Berkeley Heights|Gillette|Stirling|Millington|Lyons|Basking Ridge|Bernardsville|Far Hills|Peapack|Gladstone",
    "down",
)
nj("5 6", [610, 550, 530, 470])
nj(
    "5 6",
    [530, 470, 486, 426, 486, 314, 525, 275],
    "|Lyndhurst|Delawanna|Passaic|Clifton|Paterson|Hawthorne|Glen Rock Main Line|Ridgewood",
    "w",
)
nj(
    "5 6",
    [530, 470, 557, 443, 557, 307, 525, 275],
    "|Rutherford|Wesmont|Garfield|Plauderville|Broadway|Radburn|Glen Rock Boro Hall|",
    "e",
)
nj(
    "5 6",
    [525, 275, 525, 170],
    "|Ho-Ho-Kus|Waldwick|Allendale|Ramsey|Ramsey Route 17 Station|Mahwah|Suffern",
    "w",
)
nj(
    "6",
    [525, 170, 449, 94, 115, 94],
    "|Sloatsburg|Tuxedo|Harriman|Salisbury Mills-Cornwall|Campbell Hall|Middletown NY|Otisville|Port Jervis",
    "up",
)
nj(
    "14",
    [610, 550, 610, 208, 558, 156],
    "|Wood-Ridge|Teterboro|Essex Street|Anderson Street|New Bridge Landing|River Edge|Oradell|Emerson|Westwood|Hillsdale|Woodcliff Lake|Park Ridge|Montvale|Pearl River|Nanuet|Spring Valley",
    "e",
)
nj("9", [610, 550, 641, 519], "|Meadowlands", "n")
nj("5 6 9 14", [610, 550, 610, 570])
nj("10 11 16", [610, 570, 540, 570, 470, 640], "|Newark Penn", "w")
nj(
    "10 11",
    [470, 640, 470, 710, 350, 830],
    "|Newark Liberty Airport|North Elizabeth|Elizabeth|Linden|Rahway",
    "w",
)
nj(
    "10",
    [350, 830, 265, 915, 170, 915, 85, 1000],
    "|Metropark|Metuchen|Edison|New Brunswick|Jersey Ave.|Princeton Junction|Hamilton|Trenton",
    "nw",
)
nj("15", [144.29, 940.71, 144.29, 900, 114.29, 870, 74, 870], "|Princeton", "n")
nj(
    "11",
    [350, 830, 435, 915, 525, 915, 585, 975],
    "|Avenel|Woodbridge|Perth Amboy|South Amboy|Aberdeen-Matawan|Hazlet|Middletown NJ|Red Bank|Little Silver|Long Branch",
    "down",
)
nj(
    "11",
    [585, 975, 585, 1080],
    "|Elberon|Allenhurst|Asbury Park|Bradley Beach|Belmar|Spring Lake|Manasquan|Point Pleasant|Bay Head",
    "e",
)
nj("16", [470, 640, 470, 675])
nj(
    "16",
    [470, 675, 425, 720, 40, 720],
    "|Union|Roselle Park|Cranford|Garwood|Westfield|Fanwood|Netherwood|Plainfield|Dunellen|Bound Brook|Bridgewater|Somerville|Raritan|North Branch|White House|Lebanon|Annandale|High Bridge",
    "down",
)

# Long Island Rail Road and East Side Access.
li("1 2 3 4 5 6 7 8 9 10 12", [*PENN, 889, 570], "|Woodside", "n")
li("1 2 4 6 7 8 9 10 12", [*GRAND_CENTRAL, 857, 551, 876, 570, 889, 570])
li(
    "3 5 10",
    [851, 581, 865, 581, 876, 570, 889, 570],
    "Long Island City|Hunterspoint Avenue|",
    "se",
)
li(
    "1 2 3 4 5 6 7 8 10 12",
    [889, 570, 990, 570, 1020, 600],
    "|Forest Hills|Kew Gardens|Jamaica",
    "n",
)
li(
    "1 2 4 6 7 8 10 12",
    [820, 720, 894, 720, 950, 664, 956, 664, 1020, 600],
    "Atlantic Terminal|Nostrand Avenue|East New York|",
    "s",
)
li("9", [889, 570, 889, 549, 920, 518, 930, 518], "|Mets-Willets Point", "up")
li("9", [930, 518, 945, 503], "|Flushing Main St", "up")
li(
    "9",
    [945, 503, 945, 475, 990, 430, 1190, 430],
    "|Murray Hill|Broadway|Auburndale|Bayside|Douglaston|Little Neck|Great Neck|Manhasset|Plandome|Port Washington",
    "up",
)
li(
    "2 3 4 5 10",
    [1020, 600, 1060, 600, 1140, 520],
    "|Hollis|Queens Village|Elmont-UBS Arena|Bellerose|Floral Park",
    "nw",
)
li("3 4 5 10", [1140, 520, 1260, 520], "|New Hyde Park|Merillon Avenue|Mineola", "up")
li("4 5 10", [1260, 520, 1375, 520], "|Carle Place|Westbury|Hicksville", "up")
li(
    "2",
    [1140, 520, 1140, 565, 1200, 625, 1285, 625],
    "|Stewart Manor|Nassau Boulevard|Garden City|Country Life Press|Hempstead",
    "se",
)
li(
    "3",
    [1260, 520, 1260, 365, 1305, 320],
    "|East Williston|Albertson|Roslyn|Greenvale|Glen Head|Sea Cliff|Glen Street|Glen Cove|Locust Valley|Oyster Bay",
    "e",
)
li(
    "10",
    [1375, 520, 1525, 370, 1710, 370],
    "|Syosset|Cold Spring Harbor|Huntington|Greenlawn|Northport|Kings Park|Smithtown|St. James|Stony Brook|Port Jefferson",
    "up",
)
li("5", [1375, 520, 1375, 680, 1435, 740])
li(
    "4",
    [1375, 520, 1560, 520],
    "|Bethpage|Farmingdale|Pinelawn|Wyandanch|Deer Park|Brentwood|Central Islip|Ronkonkoma",
    "up",
)
li(
    "13",
    [1560, 520, 1650, 520, 1740, 430],
    "|Medford|Yaphank-BNL|Riverhead|Mattituck|Southold|Greenport",
    "se",
)
li(
    "1 5 6 7 8",
    [1020, 600, 1160, 740],
    "|Locust Manor|Laurelton|Rosedale|Valley Stream",
    "sw",
)
li("1 5 6 8", [1020, 600, 1080, 600, 1160, 680, 1160, 740], "|St. Albans|")
li("1 5 6", [1160, 740, 1225, 740], "|Lynbrook", "s")
li(
    "1 5",
    [1225, 740, 1435, 740],
    "|Rockville Centre|Baldwin|Freeport|Merrick|Bellmore|Wantagh|Seaford|Massapequa|Massapequa Park|Amityville|Copiague|Lindenhurst|Babylon",
    "down",
)
li(
    "5",
    [1435, 740, 1595, 740, 1750, 585],
    "|Bay Shore|Islip|Great River|Oakdale|Sayville|Patchogue|Bellport|Mastic-Shirley|Speonk|Westhampton|Hampton Bays|Southampton|Bridgehampton|East Hampton|Amagansett|Montauk",
    "up",
)
li(
    "7",
    [1160, 740, 1160, 785, 1030, 915],
    "|Gibson|Hewlett|Woodmere|Cedarhurst|Lawrence|Inwood|Far Rockaway",
    "w",
)
li(
    "6",
    [1225, 740, 1225, 860, 1185, 900],
    "|Centre Avenue|East Rockaway|Oceanside|Island Park|Long Beach",
    "e",
)
li(
    "8",
    [1160, 740, 1235, 665, 1310, 665],
    "|Westwood|Malverne|Lakeview|Hempstead Gardens|West Hempstead",
    "n",
)


# Calibrate LIRR stops against their subway interchanges instead of
# dividing the long gaps across Queens and Brooklyn into equal intervals.
for name, xy in [
    ("Nostrand Avenue", [850, 720]),
    ("East New York", [918, 696]),
    ("Forest Hills", [964, 570]),
    ("Kew Gardens", [988, 570]),
    ("Hunterspoint Avenue", [865, 581]),
]:
    stations[by_name[name][0]]["xy"] = xy


# Intercity routes share trunks. Separate paths for each destination group
# keep filtering honest. The diagram renderer handles offsets at display size.
def amtrak(anchor, pts):
    """Select the intercity services that reach this named destination.

    Reuse the commuter stations already placed on this trunk. Intermediate
    calls vary by train, so the shared path alone cannot imply a stop.
    """
    station = rail["stations"][by_name[anchor][0]]
    run(" ".join(r for r in station["routes"] if r.startswith("amtrak-")), pts)


west = " ".join(
    r["id"]
    for r in rail["routes"]
    if r["network"] == "amtrak"
    and r["id"] not in rail["stations"][by_name["Poughkeepsie"][0]]["routes"]
)
run(
    west,
    [
        85,
        1000,
        170,
        915,
        265,
        915,
        350,
        830,
        470,
        710,
        470,
        640,
        540,
        570,
        610,
        570,
        *PENN,
    ],
)
amtrak("Poughkeepsie", [*PENN, 730, 550, 730, 350, 702, 322, 702, 32])
amtrak(
    "New Haven",
    [
        *PENN,
        866,
        570,
        934,
        502,
        934,
        446,
        916,
        428,
        916,
        289,
        960,
        245,
        1300,
        245,
        1380,
        165,
        1700,
        165,
    ],
)

# PATH, light rail, airport circulators and Staten Island.
pa("RED", [470, 640, 490, 660, 560, 660], "|Harrison|Journal Square", "s")
pa("RED YEL ATW", [560, 660, 580, 680, 615, 680], "|Grove Street|", "s")
pa("RED", [615, 680, 665, 680], "|Exchange Place", "s")
pa("GRE RED", [665, 680, 673, 672, 757, 672], "|World Trade Center", "s")
pa("BLU GRE ATW", [640, 637, 640, 660], "|Newport", "e")
pa("GRE", [640, 660, 645, 660, 665, 680])
pa("YEL ATW", [640, 660, 620, 680, 615, 680])
pa(
    "BLU YEL ATW",
    [640, 660, 716, 660, 773, 603, 773, 580],
    "|Christopher Street|9th Street|14th Street|23rd Street|33rd Street",
    "n",
)
nj(
    "4",
    [520, 782, 560, 742, 608, 742, 665, 685, 665, 680, 645, 660, 640, 660, 640, 637],
    "8th Street|22nd Street|34th Street|45th Street|Danforth Avenue|Richard Street|Liberty State Park-Ride|Jersey Avenue|Marin Boulevard|Essex Street||Harborside|Harsimus Cove||",
    "e",
)
nj(
    "4",
    [608, 742, 568, 702, 530, 702],
    "|Garfield Avenue|MLK Drive|West Side Avenue",
    "s",
)
nj(
    "4",
    [640, 637, 664, 613, 664, 491, 645, 472],
    "|2nd Street|9th Street|Lincoln Harbor|Port Imperial|Bergenline Ave|Tonnelle Avenue",
    "e",
)
nj(
    "13",
    [464, 525, 464, 576, 470, 582, 470, 640],
    "|Harriet Tubman Square|Riverfront Stadium|Atlantic Street|NJPAC/Centre Street|",
    "e",
)
nj(
    "13",
    [470, 640, 441, 611, 371, 611, 342, 582, 342, 553],
    "|Military Park|Washington Street|Warren Street|Norfolk Street|Orange Street|Park Avenue Newark|Bloomfield Avenue|Davenport Avenue|Branch Brook Park|Silver Lake|Grove Street",
    "s",
)
run(
    "subway-SI",
    [675, 787, 675, 822, 570, 927],
    "St George|Tompkinsville|Stapleton|Clifton|Grasmere|Old Town|Dongan Hills|Jefferson Av|Grant City|New Dorp|Oakwood Heights|Bay Terrace|Great Kills|Eltingville|Annadale|Huguenot|Prince's Bay|Pleasant Plains|Richmond Valley|Arthur Kill|Tottenville",
    "e",
)
run("jfk-2878", [1020, 600, 1020, 764], "|Federal Circle", "e")
run("jfk-2879", [953, 764, 1020, 764], "Howard Beach–JFK Airport|Lefferts Blvd|", "n")
run(
    "jfk-2877 jfk-2878 jfk-2879",
    [1020, 764, 1055, 799, 1055, 845, 997, 845, 997, 799, 1020, 776, 1020, 764],
    "|JFK Terminal 8|JFK Terminal 7|JFK Terminal 5|JFK Terminal 4|JFK Terminal 1|",
    "e",
)
air_start = stations[by_name["Newark Liberty Airport"][0]]["xy"][1]
run(
    "air-ewr",
    [470, air_start, 493, air_start + 23, 493, air_start + 91],
    "|EWR Parking P4|EWR Terminal C|EWR Terminal B|EWR Parking P3|EWR Terminal A",
    "e",
)


# NYC subway trunks. Divide the downtown grid into station sequences.
def subway(ids, coords, stops):
    """Resolve parent station codes before passing a stop list to run().

    A24:A31 includes both ends and skips unused IDs. Reverse ranges follow
    the direction of the polyline. An underscore leaves one interval empty.
    """
    keys = []
    for k in stops.split():
        if k == "_":
            keys.append("")
        elif ":" in k:
            a, b = k.split(":")
            sign = 1 if int(b[1:]) > int(a[1:]) else -1
            keys.extend(
                "@" + a[0] + str(i).zfill(2)
                for i in range(int(a[1:]), int(b[1:]) + sign, sign)
                if "subway-" + a[0] + str(i).zfill(2) in by_code
            )
        else:
            keys.append("@" + k)
    run(" ".join("subway-" + i for i in ids.split()), coords, "|".join(keys))


def platform(code: str) -> list[float]:
    """Read an already placed subway anchor in diagram units.

    Expanding *platform(code) into a run copies its current coordinates.
    A later anchor() moves the marker only, so check incident paths too.
    """
    return stations[by_code["subway-" + code]]["xy"]


stations[by_name["New Haven"][0]]["xy"] = [1700, 165]

subway("1", [751, 331, 751, 413, 744, 420, 744, 502], "101:120")
subway("1 2 3", [744, 502, 744, 524, 758, 538, 758, 647], "_ 121:137")
subway("1", [758, 647, 758, 650, 751, 657, 751, 690, 765, 704], "_ 138:142")
subway("2 3", [758, 647, 767, 656, 767, 687, 798, 718, 821, 718], "_ 228:235")
subway("2 3 4 5", [821, 718, 854, 751], "_ 236:239")
subway("2 5", [854, 751, 854, 841], "_ 241:247")
subway("3 4 2 5", [854, 751, 879, 726, 949, 726], "_ 248:257")
subway("2 3", [744, 502, 752, 502, 784, 470, 784, 457], "_ 227:224")
subway("3", [784, 457, 784, 438], "_ 302 301")
subway("2", [784, 457, 802, 439, 852, 439, 874, 417, 874, 326], "_ 222:201")
subway("5", [*platform("213"), 905, 386, 905, 324], "_ 505:501")
subway("4", [835, 337, 835, 440, 811, 464], "401:416")
subway("6 6X", [912, 393, 912, 414, 865, 461, 811, 461], "601:619")
subway("6 6X", [811, 461, 811, 464], "")
subway("4 5 6 6X", [811, 464, 813, 466, 813, 601, 789, 625, 789, 658], "621:640")
subway(
    "4 5", [789, 658, 789, 669, 773, 685, 773, 696, 795, 718, 821, 718], "_ 418:423 _"
)
subway(
    "5",
    [*platform("204"), 874, 417, 852, 439, 802, 439, 797, 444, 797, 450, 811, 464],
    "",
)
# Keep the closely spaced Queens platforms on one horizontal run so
# their angled names can be read in sequence all the way to the river.
subway("7 7X", [936, 505, 936, 512, 930, 518], "701 702")
subway("7 7X", [930, 518, 925, 523, 925, 535, 915, 545, 856, 545], "_ 705:719")
subway("7 7X", [856, 545, 856, 553, 851, 558, 813, 558], "_ 720 721 723")
subway("7 7X", [813, 558, 739, 558, 727, 570, 727, 578], "_ 724 725 726")
subway("GS", [799, 554, 764, 554], "901 902")
subway("A", [761, 367, 761, 405, 755, 411, 755, 450], "A02:A12")
subway("C", [755, 420, 755, 450], "")
subway("A C B D", [755, 450, 755, 502], "_ A14:A19")
subway("A B C D", [755, 502, 755, 533], "_ A20:A24")
subway("A C", [755, 533, 742, 546], "")
subway("A C E", [742, 546, 742, 608, 762, 628, 762, 659], "_ A25:A36")
subway("E", [762, 659, 762, 667, 757, 672], "_ E01")
subway("A C", [762, 659, 762, 674, 797, 709, 867, 709, 892, 684, 964, 684], "_ A38:A55")
subway("A", [964, 684, 988, 684, 1007, 665], "_ A57:A65")
subway("A", [988, 684, 953, 719, 953, 801], "_ H01:H04")
subway("A", [953, 801, 981, 829, 981, 890, 1015, 924], "_ H06:H11")
subway("A H", [953, 801, 953, 873, 913, 913, 877, 913], "_ H12:H15")
subway("D", [848, 345, 848, 416, 814, 450, 755, 450], "D01:D13")
subway("B", [*platform("D03"), 848, 416, 814, 450, 755, 450], "")
subway("B D", [755, 533, 764, 542, 779, 542], "_ D14")
subway(
    "B D F FX M",
    [779, 542, 779, 610, 766, 623, 766, 629, 774, 637, 796, 637],
    "_ D15:D21",
)
subway("B D", [796, 637, 816, 657, 816, 684, 812, 688, 812, 718, 821, 718], "_ D22 _")
subway("Q", [821, 718, 871, 768, 871, 860, 851, 880, 810, 880], "D24:D43")
subway("B", [821, 718, 871, 768, 871, 860, 851, 880, *platform("D40")], "")
subway("D N R W", [821, 718, 786, 753, 786, 791], "R31:R36")
subway("D", [786, 791, 803, 808, 803, 873, 810, 880], "_ B12:B23 _")
subway("R W", [786, 791, 803, 808, *platform("B21")], "")
subway("N R W", [786, 791, 786, 818], "_ R39:R41")
subway("N", [786, 818, 824, 818, 824, 866, 810, 880], "_ N02:N10 _")
subway("W", [786, 818, 824, 818, 824, 866, *platform("N10")], "")
subway("R", [786, 818, 764, 840, 764, 863], "_ R42:R45")
# Split the Culver Line at F27, where the set of through services changes.
subway(
    "F FX", [796, 637, 819, 637, 836, 654, 836, 677, 804, 709, 804, 728], "_ F14:F18 _"
)
subway("G", [860, 543, 860, 605, 885, 630, 885, 670, 846, 709, 811, 709], "G22:G36 _")
subway("G", [811, 709, 811, 721, 804, 728], "")
subway("F FX G", [804, 728, 804, 748, 834, 778], "F20:F27")
subway("F FX", [834, 778, 834, 870, 824, 880, 810, 880], "_ F29:F39 _")

# Queens Plaza, Court Square and Queensbridge occupy distinct platforms.
subway("E F FX M R", [971, 548, 953, 530, 865, 530, 860, 535], "G08:G21")
subway("F FX E", [1012, 525, 994, 525, 971, 548], "F01:F07 _")
subway("E", [1030, 609, 1000, 609, 987, 596, 987, 532], "G05:G07 _")
subway("E F FX", [860, 535, 853, 542, 779, 542], "F09 F11 F12 _")
subway("E", [779, 542, 746, 542, 742, 546], "")
subway("F M", [860, 535, 850, 525, 790, 525, 779, 536, 779, 542], "B04 B06 B08 B10")
subway("J Z", [1030, 609, 1010, 609], "")
subway("J Z", [1010, 609, 979, 609, 926, 662, 899, 662, 875, 638], "_ J12:J31 _")
subway("M", [953, 598, 915, 598, 875, 638], "M01:M10 _")
subway("J M Z", [875, 638, 820, 638], "M11:M18")
subway("M", [820, 638, 797, 638, 796, 637], "")
subway("J Z", [820, 638, 796, 662, 796, 666, 773, 689], "_ M19:M23")
subway("L", [742, 611, 902, 611, 924, 633, 924, 715, 963, 754], "L01:L29")
subway("N W", [911, 451, 881, 481, 881, 503, 849, 535], "R01:R09")
subway("R", [860, 535, 849, 535], "")
subway("N R W", [849, 535, 847, 533, 813, 533], "_ R11:R14")
subway("N Q R W", [813, 533, 768, 533, 763, 538, 763, 553], "")
subway("N Q R W", [763, 553, 788, 578, 788, 609, 779, 618, 779, 649], "_ R15:R23")
subway("R W N", [779, 649, 779, 698, 799, 718, 821, 718], "_ R24:R30 _")
subway("N Q", [779, 649, 812, 682, 812, 718, 821, 718], "Q01 _")
subway("Q N R", [813, 533, 813, 525, 828, 510, 828, 502], "_ _ Q03:Q05")
subway("FS", [832, 709, 832, 729, *platform("D26")], "S01:S04 _")


# Anchor the platforms at complex stations, instead of spacing them uniformly.
def anchor(code, x, y):
    """Override a schematic platform while preserving the GTFS record."""
    stations[by_code["subway-" + code]]["xy"] = [x, y]


# Preserve stop ordering along the north-south Manhattan trunks.
def redistribute(x, top, bottom, codes):
    """Space the named platforms along a vertical between two fixed rows."""
    ids = codes.split()
    for j, key in enumerate(ids):
        anchor(key, x, top + (bottom - top) * j / (len(ids) - 1))


redistribute(834, 787, 869, "F29 F30 F31 F32 F33 F34 F35 F36 F38 F39")
# A shared row is a cross street, not an equal fraction of each line.
# Keep the two 34 St subway platforms on the south side of the intercity
# trunk so the wide corridor does not hide them at close zoom.
redistribute(751, 369, 413, "107 108 109 110 111 112")
redistribute(744, 434, 458, "113 114 115")
redistribute(761, 367, 404, "A02 A03 A05 A06")
redistribute(755, 411, 450, "A07 A09 A10 A11 A12")
anchor("A09", 755, 420)
anchor("A14", 755, 462)
anchor("224", 784, 460)
anchor("225", 780, 474)
anchor("226", 773, 481)
anchor("227", 766, 488)
for row, west, park, east in [
    (474, "116", "A15", "621"),
    (481, "117", "A16", "622"),
    (488, "118", "A17", "623"),
    (495, "119", "A18", "624"),
    (502, "120", "A19", "625"),
    (509, "121", "A20", "626"),
    (516, "122", "A21", "627"),
    (523, "123", "A22", "628"),
]:
    anchor(west, 744, row)
    anchor(park, 755, row)
    anchor(east, 813, row)

# The north-south trunks change order at Columbus Circle. Eighth Avenue
# runs west of Seventh from the Port Authority through Penn and Chelsea.
anchor("124", 748, 528)
anchor("125", 753, 533)
anchor("A24", 755, 533)
anchor("126", 758, 546)
anchor("127", 758, 558)
anchor("725", 758, 558)
anchor("724", 785, 558)
anchor("A25", 742, 546)
anchor("A27", 742, 558)
anchor("R14", 768, 533)
anchor("R15", 763, 546)
anchor("R16", 763, 553)
anchor("D15", 779, 548)
anchor("D16", 779, 558)
anchor("629", 813, 533)
anchor("630", 813, 545)
anchor("631", 813, 558)
anchor("Q03", 820, 518)
anchor("Q04", 828, 509)
anchor("B10", 779, 536)
anchor("L02", 778, 611)
anchor("L03", 798, 611)
anchor("L05", 813, 611)
anchor("L06", 825, 611)
redistribute(758, 578, 611, "128 129 130 131 132")
redistribute(758, 617, 647, "133 134 135 136 137")
redistribute(742, 578, 608, "A28 A30 A31")
redistribute(779, 578, 610, "D17 D18 D19")
redistribute(788, 578, 609, "R17 R18 R19 R20")
redistribute(813, 578, 601, "632 633 634")
anchor("635", 803, 611)
anchor("636", 795, 619)
anchor("637", 789, 631)
anchor("A32", 762, 628)
anchor("D20", 766, 628)
# Greenpoint is south of the Long Island City rail yard. A marker on the
# crossing would imply a transfer between the G and the LIRR.
anchor("G26", 860, 590)
anchor("E01", 757, 672)
anchor("138", 751, 672)
anchor("139", 751, 686)
anchor("228", 767, 661)
anchor("229", 767, 674)
anchor("230", 767, 685)
# PATH turns onto Sixth Avenue north of Christopher Street.
for name, xy in [
    ("Christopher Street", [748, 628]),
    ("9th Street", [760, 616]),
    ("14th Street", [765, 611]),
    ("23rd Street", [773, 595]),
]:
    stations[
        next(i for i in by_name[name] if "path-BLU" in rail["stations"][i]["routes"])
    ]["xy"] = xy
for code, x, y in [
    ("R11", 819, 533),
    ("A57", 970, 684),
    ("A59", 976, 684),
    ("A60", 982, 684),
    ("A61", 988, 684),
    ("F09", 854, 541),
    ("G22", 860, 543),
    ("B04", 854, 529),
    ("B08", 813, 525),
    ("G06", 1010, 609),
    ("G07", 987, 590),
    ("G14", 914, 530),
    ("F12", 793, 542),
    ("F11", 817, 542),
    ("B06", 843, 525),
    ("L08", 851, 611),
    ("L10", 866, 611),
    ("L11", 873, 611),
    ("L12", 880, 611),
    ("L13", 887, 611),
    ("L14", 894, 611),
    ("L15", 901, 611),
    ("L16", 907, 616),
    ("L17", 913, 622),
    ("M08", 907, 606),
    ("G29", 868, 613),
    ("G30", 878, 623),
    ("M14", 853, 638),
    ("M13", 861, 638),
    ("M12", 868, 638),
    ("720", 856, 553),
    ("721", 846, 558),
    ("D11", 817, 447),
    ("D10", 824, 440),
    ("D09", 832, 432),
    ("D08", 840, 424),
    ("D07", 848, 416),
    ("D14", 764, 542),
    ("M16", 845, 638),
    ("M19", 810, 648),
    ("M20", 803, 655),
    ("M21", 796, 663),
    ("M22", 786, 676),
    ("F14", 807, 637),
    ("F15", 816, 637),
    ("F16", 826, 644),
    ("F18", 836, 676),
    ("D22", 816, 657),
    ("418", 782, 676),
    ("419", 775, 683),
    ("420", 773, 693),
    ("231", 798, 718),
    ("232", 804, 718),
    ("233", 810, 718),
    ("234", 815, 718),
    ("A40", 797, 709),
    ("A41", 804, 709),
    ("A42", 811, 709),
    ("A43", 818, 709),
    ("A44", 825, 709),
    ("Q01", 784, 654),
    ("R26", 779, 687),
    ("R27", 779, 697),
    ("R28", 795, 714),
    ("R29", 804, 718),
    ("R30", 812, 718),
]:
    anchor(code, x, y)
# The Harlem River separates the Bronx stops from the Manhattan grid.
# Keep the Hudson Line on its north/east bank as far as the railway bridge.
for name, xy in [
    ("Marble Hill", [734, 347]),
    ("University Heights", [778, 377]),
    ("Morris Heights", [788, 402]),
    ("Yankees-E 153 St", [803, 417]),
]:
    stations[by_name[name][0]]["xy"] = xy
redistribute(751, 331, 347, "101 103 104 106")
anchor("D12", 773, 450)
anchor("221", 801, 440)
anchor("222", 797, 444)
anchor("R01", 911, 451)
anchor("R03", 896, 466)
anchor("R09", 849, 535)
anchor("R04", 881, 484)
anchor("R13", 792, 533)


def validate_service(uid, route):
    """Check one route after all manual platform adjustments.

    Check shared platforms against each service independently. Each station
    must touch the service's path, and every open end must meet a served
    station or an explicit out-of-zone continuation.
    Allow 0.05 diagram units for rounding interpolated positions.
    """
    alignment = union_all(
        [LineString(s["path"]) for s in segments if uid in s["routes"]]
    )
    served = [
        Point(stations[i]["xy"])
        for i, stop in enumerate(rail["stations"])
        if uid in stop["routes"]
    ]
    for point in served:
        assert point.distance(alignment) < 0.05, (uid, "off route", point)

    # Noding the union splits intersections and dissolves duplicate edges.
    # Count only degree-one ends, so a bend or a join cannot look like a stub.
    degree = Counter(
        vertex
        for edge in get_parts(alignment)
        for vertex in (edge.coords[0], edge.coords[-1])
    )
    for vertex, count in degree.items():
        if count != 1:
            continue
        if any(
            vertex == tuple(stations[exit["boundary"]]["xy"])
            for exit in route.get("continuations", [])
        ):
            continue
        assert min(p.distance(Point(vertex)) for p in served) < 0.05, (
            uid,
            "unserved end",
            vertex,
        )


def validate_diagram():
    """Reject missing platforms before looking up individual service paths."""
    missing = [
        (i, s["name"], s["codes"])
        for i, s in enumerate(rail["stations"])
        if i not in stations
    ]
    print(len(stations), "mapped.", len(missing), "missing.", missing[:35])
    assert not missing
    for uid, route in routes.items():
        validate_service(uid, route)


validate_diagram()
(OUT / "ny-diagram.json").write_text(
    json.dumps({"stations": stations, "segments": segments}, separators=(",", ":"))
)
