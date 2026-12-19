# Viewport delivery measurements

At Grand Central the median Cloudflare visit reached an interactive map in **272 ms**, down from **447 ms**. The browser
requested a base drawing and four cells. Together they carried 129.5 KiB of compressed artwork, down from 344.4 KiB.
Chromium mounted 1,415 of the original 5,408 SVG elements. The largest reduction was at Hicksville, where the new
drawing used 73 elements.

The deployed overview transferred 299.2 KiB, down from 335.4 KiB. It took longer to become interactive in these three
trials. The median rose from 527 to 554 ms and the maximum rose from 669 to 931 ms. The slowest trial spent 434 ms
waiting for the first byte. The detailed views saw the largest gains because they could skip most of the artwork.

The first trip into an unseen area can now require another transfer. A warm, whole sheet already contained all of those
features. The trade is especially clear on the schematic map. At the Manhattan bookmark the deployed diagram went from
52.5 to 66.1 KiB across ten requests, while the active element count fell from 4,708 to 2,135. Adjacent cells repeat
long paths and compression dictionaries. Deduplication happens before XML parsing. The [delivery guide](delivery.md)
covers the grid sizing trials, memory limits and choice of Workers Static Assets.

The slowest local operation without network throttling took **893 ms** on the CPU-limited phone. The slowest Cloudflare
operation took **931 ms**. Both were initial loads. The previous build's desktop zoom out took up to 1,134 ms locally
and 1,207 ms on Cloudflare. The new maxima were 886 and 719 ms respectively, including the entire gesture. Some first
paints and projection changes still exceeded the tighter targets below.

On the private Worker, median time from pointer release to sharp detail fell from 177 to 92 ms on a first pan and from
178 to 38 ms on return. Selecting the station took 245 ms, down from 545 ms. The overall frame median remained near 17
ms. Short stalls still occurred. For example, the longest observed frame in the first pan took 130 ms, down from 170 ms.

## Timing budgets

The table uses the slowest sample in each profile, in milliseconds. Each positive number in parentheses is the amount
over that column's target. The one-second ceiling applies to every timing in a profile without network throttling,
including each frame interval and the full time from the first gesture event to sharp detail. Numbers here are rounded
up.

| Profile      | First paint (100) | Warm projection (50) | Warm zone (50) | Cold projection (250) | Cold zone (250) | Slowest operation |
| ------------ | ----------------: | -------------------: | -------------: | --------------------: | --------------: | ----------------- |
| Desktop      |          104 (+4) |            145 (+95) |             46 |            370 (+120) |             137 | zoom out 886      |
| Phone        |                96 |                   36 |        53 (+3) |                   178 |             106 | zoom out 511      |
| CPU limit    |        236 (+136) |           261 (+211) |     307 (+257) |            451 (+201) |       301 (+51) | overview 894      |
| Slow network |        312 (+212) |           250 (+200) |     274 (+224) |            811 (+561) |       268 (+18) | overview 950      |
| Cloudflare   |        616 (+516) |            106 (+56) |             43 |                   194 |             188 | overview 931      |

### Where the time goes

- The first desktop paint reached 104 ms in one local trial. On the CPU-limited phone the first overview reached 216 ms
  and the Hicksville visit reached 236 ms. The document still contains a 318,249-byte uncompressed page with a complete
  server-rendered overview. Phones now defer the collapsed network list and avoid a second layout of the desktop drawing
  while loading the native one.
- In the slowest desktop projection switch Chromium finished receiving the geographic drawing at 105 ms. The remaining
  264 ms included decoding and presenting the new surface. The slowest immediate return took 145 ms with no network
  requests. The phone's 53 ms warm zone switch also required no transfer.
- The slowest CPU-limited load took 893 ms. Chromium finished reading the phone's native drawing at 369 ms. The
  remaining 524 ms included the controls, decoding, layout and paint. On the slowest cold geographic switch, the last
  resource arrived at 96 ms, leaving 354 ms of browser work. The cold zone switch took 301 ms, including 192 ms after
  the last resource arrived. Low-memory devices discard inactive surfaces. On the slowest return to the diagram, the SVG
  was available in 9 ms and the switch finished in 261 ms. The slowest return to New York spent 297 ms after the SVG
  arrived.
- On the private Worker the slowest overview request waited 434 ms for the first byte of HTML. First paint came at 616
  ms, the controls module finished at 810 ms and the map was interactive at 931 ms. These measurements include the
  authenticated preview route and a fresh connection. They cannot isolate the public site's response time.
- With network throttling, the slowest initial load reached the controls module at 417 ms. The closer drawing started at
  547 ms and arrived at 674 ms. The screen was interactive at 949 ms. A cold geographic switch fetched the SVG and
  temporary preview together, taking up to 488 ms to receive both, then another 322 ms to finish the switch. The cold
  zone preview arrived at 224 ms in a 267 ms switch. On warm returns, the phone had the SVG within 9 ms but still needed
  to rebuild the drawing.

Two earlier development runs crossed one second without artificial network throttling. An earlier phone build reached
1,038 ms with CPU slowdown. A preview navigation reached 1,089 ms, including 537 ms to the first byte of the document
and a catalog transfer that finished at 943 ms. A previous throttled run peaked at 1,051 ms. Network variance and
machine load still matter, especially for the first connection. The ceiling check applies to each measured trial and
cannot guarantee an upper bound for future visits.

### Immediate and delayed returns

Returning to the schematic view immediately after a cold geographic switch was slower than switching back after a pause.
In a separate desktop diagnostic before the tap scheduling change, three immediate returns took 24, 111 and 109 ms. The
last two used just 20 and 21 ms of main-thread task time and made no further requests. When the driver paused 400 ms
after each switch, the return to the diagram took 11, 14 and 11 ms. The delay is consistent with waiting for a frame
while the browser finishes the previous drawing. The measurements cannot assign all the remaining time to a particular
compositor task.

Under the CPU limit the same pause had little effect. The phone had released the other surface. Each immediate return
took 250–288 ms, with 27–31 ms of layout and 66–88 ms of style work. For this diagnostic the driver sampled Chromium's
Performance.getMetrics counters before and after each action. The timing tables use the original sequence without the
diagnostic calls or pauses.

The separate `pnpm bench:cold` check passed all eight desktop and phone combinations in both directions between New York
and Washington, across both projections. Activations took 88.4–187.5 ms including outstanding transfers. That check uses
a real pointer press before the click, while the paired trials activate the picker item directly.

## How to read the measurements

The [benchmark commands](maintenance.md#benchmark-map-delivery) exercise two production builds with the same driver. The
reference is [`ef5eb83`](https://github.com/Chinay-Domitrix/railmap/commit/ef5eb836b07caaa4b2e89453d7b211f4d1400178).
Both builds ran on the same Ryzen 7 6800H machine under WSL2 (Linux 6.18.58.1) with Node 26.15.1 and Playwright Chromium
160.0.8195.19. These are lab measurements. The phone profiles use a narrow Chromium window, with no physical
touchscreen, cellular radio or mobile GPU.

| Profile      | Viewport   | Repetitions per build | Conditions                                                                                          |
| ------------ | ---------- | --------------------- | --------------------------------------------------------------------------------------------------- |
| Desktop      | 1440 × 900 | 5                     | Local Vite preview                                                                                  |
| Phone        | 390 × 844  | 5                     | Local Vite preview                                                                                  |
| CPU limit    | 390 × 844  | 5                     | Phone with 3× CPU slowdown, 96 MiB V8 old space, 64 MiB GPU budget and 2 GiB reported device memory |
| Slow network | 390 × 844  | 5                     | CPU limit plus 80 ms latency and 10/2 Mbit/s download/upload limits                                 |
| Cloudflare   | 1440 × 900 | 3                     | Two successive builds on the same private Worker, without artificial throttling                     |

Each run starts with a fresh context at the New York overview. The driver holds the speculative geographic read until
the projection switch. Returning to the diagram tests the warm path. The next pair switches to Washington and back. Both
cold switches require an actual vector transfer. On a device with a small memory budget, a warm visit may still require
parsing a cached document. The private Worker adds a credential check and disables HTTP storage, so its warm
measurements capture reuse within the page. A subsequent page load on that host may require downloading files again.

The driver navigates back to the overview and clears the HTTP cache before opening a detailed Grand Central link. It
simulates moderate memory pressure on the two restricted profiles, pans 2,400 pixels west and returns, then zooms out
one native level and back. It selects Grand Central and its first listed service. Finally it opens geographic bookmarks
at Newark Penn and Hicksville and a schematic bookmark near Grand Central in the same context. Those last three
navigations can reuse cached resources. The desktop geographic levels are 11800 and 7200. The phone uses 7200 and 4400.

A timed operation ends after a rendering opportunity with the requested sheet, camera and ready controls. The driver
waits for the gesture transform and pending state to clear. Station and service timings include the pin or service
overlay. Frame intervals include script and rendering delays between simulated inputs. The results measure the browser’s
rendering opportunities. Physical display latency is outside the measurement. Resource Timing counts same-origin reads
that start and finish during the measured interval. Background activity outside it is excluded. Heap snapshots record
live allocations at that point, including garbage awaiting collection. They do not measure process RSS or peak GPU use.

## Rendering checks

The artwork test compares two 960 × 600 crops of each of 263 native drawings in the 14 regions. The light crop is
centered on a busy station. The dark crop also exercises a nearby grid boundary on partitioned sheets. The reference is
the corresponding complete SVG rendered by the same Chromium with the bundled font. Of 526 image pairs, 524 matched
exactly. At Chicago geographic level 11800, one pixel in light mode and two in dark mode differed along the shoreline by
one step in an 8-bit channel.

Separate visual checks used the application at 1440 × 900 in Midtown, 1133 × 744 and 1190 × 780 at Secaucus, and 390 ×
844 at Mineola and Grand Central, each in both themes. The phone view at Mineola places a station within a pixel of a
cell boundary. The browser tests also exercise picking and network visibility there, late responses, retries, timed
bookmarks and all four viewport export formats while artwork is in flight.

## Cost of the detailed artwork

These medians count only the matching SVG or fragments transferred over the network during that action. Sizes are in
KiB. A zero means the browser already had the drawing or the read started earlier. The work tables below also include
decoded bytes served from cache. The count of active SVG descendants includes the drawing's groups and transparent hit
targets. Each pair reads from the reference to the new build.

| Profile    | Camera        | Drawing requests |       Encoded |        Decoded |      Active | Reduction in elements |
| ---------- | ------------- | ---------------: | ------------: | -------------: | ----------: | --------------------: |
| Desktop    | Grand Central |            1 → 5 | 430.2 → 127.4 | 1685.3 → 789.1 | 5408 → 1415 |                 73.8% |
| Desktop    | Newark Penn   |            0 → 0 |     0.0 → 0.0 |      0.0 → 0.0 |  5408 → 392 |                 92.8% |
| Desktop    | Hicksville    |            0 → 4 |    0.0 → 15.1 |     0.0 → 88.9 |   5408 → 73 |                 98.7% |
| Desktop    | diagram       |           0 → 10 |    0.0 → 63.8 |    0.0 → 548.1 | 4708 → 2135 |                 54.7% |
| Phone      | Grand Central |            1 → 3 | 399.7 → 111.9 | 1580.6 → 745.5 | 5163 → 1093 |                 78.8% |
| Phone      | Newark Penn   |            0 → 0 |     0.0 → 0.0 |      0.0 → 0.0 |  5163 → 351 |                 93.2% |
| Phone      | Hicksville    |            0 → 4 |    0.0 → 22.5 |    0.0 → 132.5 |   5163 → 71 |                 98.6% |
| Phone      | diagram       |            0 → 3 |    0.0 → 32.4 |    0.0 → 301.8 | 4447 → 1763 |                 60.4% |
| Cloudflare | Grand Central |            1 → 5 | 344.4 → 129.5 | 1685.3 → 789.1 | 5408 → 1415 |                 73.8% |
| Cloudflare | Newark Penn   |            1 → 5 |  344.6 → 66.1 | 1685.3 → 308.2 |  5408 → 392 |                 92.8% |
| Cloudflare | Hicksville    |            1 → 5 |  344.6 → 44.3 | 1685.3 → 161.2 |   5408 → 73 |                 98.7% |
| Cloudflare | diagram       |           1 → 10 |   52.5 → 66.1 |  539.1 → 548.1 | 4708 → 2135 |                 54.7% |

## Retained memory

The work tables show snapshots at interactive paint. To separate retained data from temporary parsing allocations, a
second experiment used the same cameras and forced garbage collection after each action. This changes the timing of
later actions. Only the memory samples from these trials are used here. Each value is a median in MiB across three runs
per build. The two columns use the V8 and embedder heap counters from Chromium.

| Profile   | Camera        |  JavaScript |         Blink |
| --------- | ------------- | ----------: | ------------: |
| Desktop   | overview      | 3.74 → 3.12 |   4.77 → 4.77 |
| Desktop   | Grand Central | 4.08 → 4.31 |  15.37 → 5.37 |
| Desktop   | unseen pan    | 4.15 → 4.64 |  15.28 → 4.49 |
| Desktop   | return pan    | 4.15 → 4.65 |  15.28 → 5.35 |
| Desktop   | zoom in       | 4.36 → 6.19 |  20.19 → 6.96 |
| Desktop   | station       | 4.41 → 6.20 |  27.68 → 6.37 |
| Desktop   | service       | 5.69 → 7.48 | 24.86 → 11.24 |
| Desktop   | Hicksville    | 4.15 → 3.71 |  15.46 → 3.04 |
| Desktop   | diagram       | 4.15 → 4.15 |  12.97 → 7.36 |
| CPU limit | overview      | 3.88 → 3.09 |   6.43 → 6.40 |
| CPU limit | Grand Central | 4.06 → 4.13 |  13.50 → 4.80 |
| CPU limit | unseen pan    | 4.13 → 4.54 |  13.24 → 3.33 |
| CPU limit | return pan    | 4.13 → 4.56 |  13.24 → 4.69 |
| CPU limit | zoom in       | 4.29 → 4.60 |  13.78 → 4.91 |
| CPU limit | station       | 4.30 → 4.74 |  13.73 → 6.29 |
| CPU limit | service       | 5.64 → 6.09 |  13.55 → 8.63 |
| CPU limit | Hicksville    | 4.06 → 3.55 |  13.42 → 2.91 |
| CPU limit | diagram       | 4.05 → 3.66 |  10.66 → 4.74 |

The temporary allocations are visible at Grand Central. After collection, the desktop browser heap fell by 10 MiB while
JavaScript retained an extra 0.23 MiB. Keeping decoded records for reuse also increases the JavaScript heap after
several moves. After zooming back in on desktop, JavaScript retained 1.83 MiB more and Blink retained 13.23 MiB less. A
one-time snapshot before collection can show the opposite pattern. The memory experiment preceded the station-tap
scheduling fix. It used one station selection, with no successive taps.

## Consecutive inputs under memory pressure

The [interaction driver](maintenance.md#measure-interaction-under-memory-pressure) exercises both projections at 1440 ×
900 with the CPU and memory limits above. The camera starts near Penn Station. Each gesture uses 48 input frames
followed by a pause. Ten successive station taps then measure the interval through the frame after the new card title
appears. These card timings can be shorter than the wait for sharp, recentered detail. Each row gives median / p95 /
maximum milliseconds for one sequence.

| Projection | Input   |   Whole sheets | Viewport delivery |
| ---------- | ------- | -------------: | ----------------: |
| Geographic | Pan     |  17 / 19 / 122 |      17 / 20 / 86 |
| Geographic | Zoom    |  19 / 31 / 127 |      17 / 25 / 86 |
| Geographic | Station | 73 / 209 / 209 |    56 / 126 / 126 |
| Schematic  | Pan     |  17 / 27 / 110 |      17 / 21 / 56 |
| Schematic  | Zoom    |  17 / 52 / 109 |      17 / 22 / 56 |
| Schematic  | Station | 68 / 172 / 172 |      51 / 98 / 98 |

Neither build rewrote the native view box during a drag or a wheel gesture. A rapid tap queues the new camera before
settling the previous gesture, so the viewer can cancel the older frame before it requests or assembles obsolete detail.

## Time to an interactive drawing

Milliseconds from navigation or input to the first settled frame. Each cell gives **median / maximum** on the previous
build, then on the new build. At these sample sizes the nearest-rank 95th percentile is the maximum. Gesture durations
include all 18 input frames.

| Action          |             Desktop |             Phone |           CPU limit |        Slow network |          Cloudflare |
| --------------- | ------------------: | ----------------: | ------------------: | ------------------: | ------------------: |
| Overview        |   240/283 → 247/364 | 298/328 → 248/262 | 1053/1128 → 751/893 | 1180/1281 → 914/949 |   527/669 → 554/931 |
| Cold projection |   170/179 → 178/369 | 186/198 → 171/178 |   431/478 → 431/450 |   846/888 → 798/810 |   167/191 → 190/194 |
| Warm projection |    100/107 → 90/145 |     21/39 → 31/36 |   258/272 → 254/261 |   317/342 → 229/250 |     96/103 → 94/106 |
| Cold zone       |     88/96 → 101/137 |    89/94 → 85/106 |   295/302 → 267/301 |   295/321 → 258/267 |   108/137 → 134/187 |
| Warm zone       |       34/38 → 31/45 |     44/56 → 32/53 |   299/337 → 274/307 |   284/326 → 238/274 |       35/36 → 37/42 |
| Warm overview   |   152/167 → 156/190 | 215/222 → 160/167 |   781/925 → 503/726 |   934/968 → 557/631 |   245/270 → 244/247 |
| Grand Central   |   375/382 → 207/227 | 320/354 → 157/164 |   890/962 → 505/649 | 1532/1586 → 812/831 |   447/469 → 272/325 |
| Unseen pan      |   750/790 → 496/537 | 587/611 → 357/375 |   822/856 → 456/466 |   814/860 → 540/556 |   703/767 → 517/566 |
| Return pan      |   748/761 → 428/476 | 573/586 → 328/337 |   827/832 → 413/482 |   854/884 → 430/449 |   720/755 → 457/457 |
| Zoom out        | 1108/1134 → 685/886 | 746/772 → 496/510 | 1347/1401 → 712/739 | 1713/1777 → 839/880 | 1106/1207 → 719/719 |
| Zoom in         |   763/788 → 508/532 | 589/593 → 415/429 | 1226/1293 → 559/588 | 1222/1270 → 575/582 |   735/736 → 509/525 |
| Station         |   477/495 → 245/326 | 242/270 → 137/145 |   603/642 → 305/350 |   608/625 → 281/367 |   545/548 → 245/270 |
| Service         |   201/209 → 162/179 |  165/190 → 90/111 |   405/530 → 257/268 |   468/494 → 360/369 |   220/220 → 156/178 |
| Newark Penn     |   245/252 → 141/162 | 240/264 → 122/126 |  894/1065 → 400/556 | 1023/1127 → 468/505 |   381/386 → 208/248 |
| Hicksville      |   234/253 → 102/177 | 218/230 → 101/111 |   850/942 → 348/646 |  994/1068 → 380/401 |   386/574 → 196/226 |
| Diagram         |   235/257 → 204/262 | 250/260 → 146/159 |   876/982 → 442/710 |  988/1104 → 520/540 |   320/341 → 289/297 |

## First paint and switch previews

First contentful paint in milliseconds, with the same median / maximum convention. A first paint may contain only the
header.

| Navigation    |         Desktop |         Phone |         CPU limit |      Slow network |        Cloudflare |
| ------------- | --------------: | ------------: | ----------------: | ----------------: | ----------------: |
| overview      | 76/104 → 84/104 | 72/80 → 80/96 | 152/188 → 156/216 | 340/356 → 296/312 | 332/440 → 380/616 |
| warm overview |   52/52 → 68/72 | 48/56 → 48/56 | 128/136 → 120/156 | 216/220 → 188/192 | 136/172 → 156/172 |
| Grand Central |   56/60 → 64/80 | 64/68 → 64/64 | 124/164 → 132/160 | 276/288 → 288/296 | 144/168 → 148/160 |
| Newark Penn   |   56/64 → 64/72 | 52/56 → 56/60 | 116/132 → 112/124 | 212/220 → 192/204 | 124/124 → 148/160 |
| Hicksville    |   64/64 → 44/68 | 44/52 → 44/52 | 124/180 → 128/236 | 192/208 → 192/204 | 112/112 → 132/156 |
| diagram       |   44/44 → 56/64 | 60/68 → 48/52 | 132/148 → 136/148 | 200/224 → 188/200 | 108/124 → 116/144 |

Element Timing records the first frame with a destination bitmap during a switch. Each entry gives median / maximum
milliseconds and the number of switches with an observed preview. A dash means Chromium reported no separate bitmap
paint before the interactive drawing.

| Switch          |               Desktop |                 Phone |                CPU limit |  Slow network |          Cloudflare |
| --------------- | --------------------: | --------------------: | -----------------------: | ------------: | ------------------: |
| cold projection | 46/60 (5) → 47/92 (5) | 41/44 (5) → 62/73 (5) | 102/127 (5) → 97/118 (4) | – (0) → – (0) |       – (0) → – (0) |
| cold zone       |         – (0) → – (0) |         – (0) → – (0) |            – (0) → – (0) | – (0) → – (0) | – (0) → 108/108 (1) |

## Gesture frames and time to sharp detail

Frame intervals are grouped across all trials for each gesture and reported as median / p95 / maximum in milliseconds.
The last column gives median / maximum milliseconds from release to the native drawing.

| Profile      |    Gesture |          Frame interval | Release to sharp detail |
| ------------ | ---------: | ----------------------: | ----------------------: |
| Desktop      | unseen pan |  17/176/189 → 17/80/142 |         186/190 → 56/67 |
| Desktop      | return pan |  17/166/174 → 17/82/113 |         197/207 → 32/44 |
| Desktop      |   zoom out |  17/161/172 → 17/87/118 |       459/466 → 217/332 |
| Desktop      |    zoom in |  17/150/164 → 17/74/113 |       232/244 → 101/110 |
| Phone        | unseen pan |     17/57/73 → 17/35/47 |         187/204 → 46/49 |
| Phone        | return pan |     17/63/72 → 17/38/52 |         178/186 → 28/33 |
| Phone        |   zoom out |     17/55/72 → 17/35/43 |       386/402 → 183/194 |
| Phone        |    zoom in |     17/53/70 → 17/45/54 |       233/247 → 100/100 |
| CPU limit    | unseen pan |    18/93/120 → 17/48/54 |        280/289 → 94/123 |
| CPU limit    | return pan |   18/109/119 → 17/28/47 |       267/287 → 119/166 |
| CPU limit    |   zoom out |   18/109/138 → 17/36/44 |       801/820 → 381/417 |
| CPU limit    |    zoom in |    17/85/125 → 17/49/54 |       790/844 → 230/244 |
| Slow network | unseen pan |   21/101/129 → 17/47/56 |       257/278 → 188/195 |
| Slow network | return pan |   17/113/134 → 17/44/48 |       282/307 → 128/134 |
| Slow network |   zoom out |   19/114/133 → 17/40/48 |     1133/1170 → 521/550 |
| Slow network |    zoom in |    17/93/117 → 17/51/54 |       807/815 → 228/236 |
| Cloudflare   | unseen pan | 17/158/170 → 17/100/130 |        177/200 → 92/119 |
| Cloudflare   | return pan |  17/160/179 → 17/88/106 |         178/184 → 38/42 |
| Cloudflare   |   zoom out |  17/150/162 → 17/89/100 |       476/583 → 276/278 |
| Cloudflare   |    zoom in |  17/135/144 → 17/87/105 |       230/234 → 101/102 |

## Work per operation

Each column shows paired medians. Transfer sizes in KiB include the browser’s estimate of response headers. Encoded
sizes count compressed response bodies sent over the network. Decoded sizes include cached reads. Mounted elements count
all SVG descendants in the viewport, including standby layers. Heap values are in MiB.

### Desktop

| Action          | Requests |      Transfer |       Encoded |         Decoded |      Active |      Mounted |     JS heap |   Blink heap |
| --------------- | -------: | ------------: | ------------: | --------------: | ----------: | -----------: | ----------: | -----------: |
| overview        |    6 → 6 | 343.9 → 299.1 | 342.1 → 297.4 | 1319.3 → 1013.5 | 2006 → 2006 |  2006 → 2006 |   5.1 → 4.5 |    6.9 → 6.8 |
| cold projection |    2 → 2 | 472.9 → 472.9 | 472.3 → 472.3 | 1122.6 → 1122.6 | 2571 → 2571 |  4577 → 4577 |   5.0 → 5.0 |  12.7 → 12.6 |
| warm projection |    0 → 0 |     0.0 → 0.0 |     0.0 → 0.0 |       0.0 → 0.0 | 2006 → 2006 |  4577 → 4577 |   5.2 → 5.3 |  12.6 → 12.5 |
| cold zone       |    3 → 3 | 124.3 → 116.3 | 123.4 → 115.4 |   312.8 → 267.9 |   995 → 995 |  5572 → 5572 |   9.1 → 8.8 |  16.9 → 16.6 |
| warm zone       |    0 → 0 |     0.0 → 0.0 |     0.0 → 0.0 |       0.0 → 0.0 | 2006 → 2006 |  6710 → 6710 |  10.7 → 8.1 |  21.1 → 21.1 |
| warm overview   |    3 → 2 |     0.9 → 0.6 |     0.0 → 0.0 | 1318.6 → 1012.7 | 2006 → 2006 |  2006 → 2006 | 12.3 → 11.2 |  26.7 → 27.0 |
| Grand Central   |   7 → 11 | 774.3 → 427.9 | 772.3 → 424.7 | 3004.6 → 1802.6 | 5408 → 1415 |  5408 → 1415 |  6.2 → 15.8 |  20.3 → 34.0 |
| unseen pan      |    0 → 4 |    0.0 → 37.9 |    0.0 → 36.7 |     0.0 → 235.8 |  5408 → 341 |   7414 → 341 |   6.3 → 7.7 |   27.6 → 8.2 |
| return pan      |    0 → 0 |     0.0 → 0.0 |     0.0 → 0.0 |       0.0 → 0.0 | 5408 → 1415 |  7414 → 1415 |   6.4 → 7.8 |   35.2 → 9.6 |
| zoom out        |    1 → 7 | 400.0 → 195.1 | 399.7 → 193.0 | 1580.6 → 1287.5 | 5163 → 2023 |  7169 → 2023 |  6.9 → 12.0 |  63.8 → 17.8 |
| zoom in         |    0 → 0 |     0.0 → 0.0 |     0.0 → 0.0 |       0.0 → 0.0 | 5408 → 1415 |  7414 → 1415 |  7.0 → 12.1 |  83.5 → 21.7 |
| station         |    1 → 0 |    61.8 → 0.0 |    61.5 → 0.0 |     539.1 → 0.0 | 5412 → 1356 | 10124 → 1356 |  7.3 → 13.7 |  97.3 → 25.2 |
| service         |    2 → 2 | 312.0 → 312.0 | 311.4 → 311.4 | 1228.3 → 1228.3 | 3124 → 3124 |  7836 → 3124 |  9.8 → 15.9 | 107.8 → 32.7 |
| Newark Penn     |    4 → 2 |     1.2 → 0.6 |     0.0 → 0.0 | 3003.9 → 1320.9 |  5408 → 392 |   5408 → 392 | 11.7 → 14.0 |  59.7 → 36.3 |
| Hicksville      |    4 → 6 |    1.2 → 16.9 |    0.0 → 15.1 | 3003.9 → 1174.0 |   5408 → 73 |    5408 → 73 | 15.4 → 15.2 |  77.5 → 16.4 |
| diagram         |   4 → 12 |    1.2 → 67.3 |    0.0 → 63.8 | 1857.7 → 1560.9 | 4708 → 2135 |  4708 → 2135 | 16.8 → 16.5 |  89.1 → 22.0 |

### Phone

| Action          | Requests |      Transfer |       Encoded |         Decoded |      Active |     Mounted |     JS heap |  Blink heap |
| --------------- | -------: | ------------: | ------------: | --------------: | ----------: | ----------: | ----------: | ----------: |
| overview        |    7 → 7 | 381.2 → 336.4 | 379.1 → 334.4 | 1619.4 → 1313.6 | 2477 → 2477 | 2477 → 2477 |   5.3 → 4.5 |  12.7 → 9.3 |
| cold projection |    2 → 2 | 472.9 → 472.9 | 472.3 → 472.3 | 1122.6 → 1122.6 | 2571 → 2571 | 5048 → 5048 |   5.2 → 5.0 | 18.7 → 15.5 |
| warm projection |    0 → 0 |     0.0 → 0.0 |     0.0 → 0.0 |       0.0 → 0.0 | 2477 → 2477 | 5048 → 5048 |   5.4 → 5.3 | 19.0 → 15.6 |
| cold zone       |    3 → 3 |  107.1 → 99.1 |  106.2 → 98.2 |   312.9 → 268.0 | 1176 → 1176 | 6224 → 6224 |   9.5 → 7.5 | 24.0 → 20.5 |
| warm zone       |    0 → 0 |     0.0 → 0.0 |     0.0 → 0.0 |       0.0 → 0.0 | 2477 → 2477 | 7362 → 7362 |  11.3 → 9.0 | 27.6 → 24.0 |
| warm overview   |    4 → 2 |     1.2 → 0.6 |     0.0 → 0.0 | 1618.7 → 1312.8 | 2477 → 2477 | 2477 → 2477 | 12.5 → 12.0 | 38.9 → 32.0 |
| Grand Central   |    7 → 9 | 743.9 → 411.9 | 741.8 → 409.3 | 2900.0 → 1759.0 | 5163 → 1093 | 5163 → 1093 |  6.3 → 15.0 | 16.3 → 37.9 |
| unseen pan      |    0 → 4 |    0.0 → 52.4 |    0.0 → 51.2 |     0.0 → 312.8 |  5163 → 224 |  7640 → 224 |   6.5 → 7.4 |  38.8 → 8.0 |
| return pan      |    0 → 0 |     0.0 → 0.0 |     0.0 → 0.0 |       0.0 → 0.0 | 5163 → 1093 | 7640 → 1093 |   6.2 → 7.5 |  26.1 → 9.5 |
| zoom out        |    1 → 5 | 353.4 → 155.4 | 353.1 → 153.9 |  1370.3 → 990.2 | 4738 → 1955 | 7215 → 1955 |  6.7 → 10.8 | 54.4 → 16.4 |
| zoom in         |    0 → 0 |     0.0 → 0.0 |     0.0 → 0.0 |       0.0 → 0.0 | 5163 → 1093 | 7640 → 1093 |  6.8 → 10.9 | 74.8 → 20.4 |
| station         |    1 → 0 |    59.3 → 0.0 |    59.0 → 0.0 |     512.1 → 0.0 | 5167 → 1320 | 9618 → 1320 |  7.1 → 12.2 | 90.3 → 23.8 |
| service         |    2 → 2 | 142.0 → 142.0 | 141.4 → 141.4 |   653.3 → 653.3 | 2173 → 2173 | 6624 → 2173 |  9.5 → 14.3 | 98.9 → 29.9 |
| Newark Penn     |    4 → 2 |     1.2 → 0.6 |     0.0 → 0.0 | 2899.2 → 1277.9 |  5163 → 351 |  5163 → 351 |  7.1 → 12.1 | 14.5 → 33.2 |
| Hicksville      |    4 → 6 |    1.2 → 24.2 |    0.0 → 22.5 | 2899.2 → 1188.6 |   5163 → 71 |   5163 → 71 | 11.0 → 16.0 | 36.9 → 36.2 |
| diagram         |    4 → 5 |    1.2 → 33.9 |    0.0 → 32.4 | 1830.7 → 1314.6 | 4447 → 1763 | 4447 → 1763 | 14.8 → 18.1 | 55.0 → 43.8 |

### CPU limit

| Action          | Requests |      Transfer |       Encoded |         Decoded |      Active |     Mounted |     JS heap |  Blink heap |
| --------------- | -------: | ------------: | ------------: | --------------: | ----------: | ----------: | ----------: | ----------: |
| overview        |    7 → 7 | 381.2 → 336.4 | 379.1 → 334.4 | 1619.4 → 1313.6 | 2477 → 2477 | 2477 → 2477 |   5.3 → 4.4 |  12.9 → 9.3 |
| cold projection |    2 → 2 | 472.9 → 472.9 | 472.3 → 472.3 | 1122.6 → 1122.6 | 2571 → 2571 | 2571 → 2571 |   5.1 → 5.0 | 18.8 → 15.3 |
| warm projection |    2 → 1 |   95.6 → 95.3 |   95.0 → 95.0 |   395.1 → 395.1 | 2477 → 2477 | 2477 → 2477 |   5.4 → 5.3 | 24.2 → 20.6 |
| cold zone       |    3 → 3 |  107.1 → 99.1 |  106.2 → 98.2 |   312.9 → 268.0 | 1176 → 1176 | 1176 → 1176 |   8.3 → 8.3 | 27.8 → 24.6 |
| warm zone       |    1 → 0 |     0.3 → 0.0 |     0.0 → 0.0 |   300.1 → 300.1 | 2477 → 2477 | 2477 → 2477 |  11.1 → 9.8 | 33.5 → 30.2 |
| warm overview   |    4 → 2 |     1.2 → 0.6 |     0.0 → 0.0 | 1618.7 → 1312.8 | 2477 → 2477 | 2477 → 2477 | 12.2 → 10.4 | 45.0 → 38.0 |
| Grand Central   |    7 → 9 | 743.9 → 411.9 | 741.8 → 409.3 | 2900.0 → 1759.0 | 5163 → 1093 | 5163 → 1093 |  14.1 → 6.3 |  33.3 → 5.8 |
| unseen pan      |    0 → 4 |    0.0 → 52.4 |    0.0 → 51.2 |     0.0 → 312.8 |  5163 → 224 |  5163 → 224 |  14.2 → 7.4 |  46.8 → 8.3 |
| return pan      |    0 → 0 |     0.0 → 0.0 |     0.0 → 0.0 |       0.0 → 0.0 | 5163 → 1093 | 5163 → 1093 |  14.3 → 8.4 | 59.7 → 11.3 |
| zoom out        |    1 → 5 | 353.4 → 155.4 | 353.1 → 153.9 |  1370.3 → 990.2 | 4738 → 1955 | 4738 → 1955 |  6.4 → 11.8 | 38.3 → 18.4 |
| zoom in         |    1 → 0 |     0.3 → 0.0 |     0.0 → 0.0 |  1580.6 → 342.5 | 5163 → 1093 | 5163 → 1093 |  6.7 → 13.7 | 60.8 → 24.2 |
| station         |    0 → 0 |     0.0 → 0.0 |     0.0 → 0.0 |       0.0 → 0.0 | 5167 → 1320 | 5167 → 1320 |  6.9 → 15.0 | 60.2 → 27.9 |
| service         |    2 → 2 | 142.0 → 142.0 | 141.4 → 141.4 |   653.3 → 653.3 | 2173 → 2173 | 2173 → 2173 |  9.1 → 17.0 | 65.3 → 33.4 |
| Newark Penn     |    4 → 2 |     1.2 → 0.6 |     0.0 → 0.0 | 2899.2 → 1277.9 |  5163 → 351 |  5163 → 351 | 11.5 → 13.6 | 42.0 → 37.1 |
| Hicksville      |    4 → 6 |    1.2 → 24.2 |    0.0 → 22.5 | 2899.2 → 1188.6 |   5163 → 71 |   5163 → 71 | 13.9 → 14.1 | 49.7 → 14.0 |
| diagram         |    4 → 5 |   60.2 → 33.9 |   59.0 → 32.4 | 1830.7 → 1314.6 | 4447 → 1763 | 4447 → 1763 | 16.7 → 18.2 | 62.2 → 21.8 |

### Slow network

| Action          | Requests |      Transfer |       Encoded |         Decoded |      Active |     Mounted |     JS heap |  Blink heap |
| --------------- | -------: | ------------: | ------------: | --------------: | ----------: | ----------: | ----------: | ----------: |
| overview        |    7 → 7 | 381.2 → 336.4 | 379.1 → 334.4 | 1619.4 → 1313.6 | 2477 → 2477 | 2477 → 2477 |   5.3 → 4.5 |  12.7 → 9.3 |
| cold projection |    2 → 2 | 472.9 → 472.9 | 472.3 → 472.3 | 1122.6 → 1122.6 | 2571 → 2571 | 2571 → 2571 |   5.2 → 5.1 | 18.9 → 15.5 |
| warm projection |    2 → 1 |   95.6 → 95.3 |   95.0 → 95.0 |   395.1 → 395.1 | 2477 → 2477 | 2477 → 2477 |   5.5 → 5.4 | 24.2 → 20.6 |
| cold zone       |    3 → 3 |  107.1 → 99.1 |  106.2 → 98.2 |   312.9 → 268.0 | 1176 → 1176 | 1176 → 1176 |   8.3 → 8.5 | 27.9 → 24.6 |
| warm zone       |    1 → 0 |     0.3 → 0.0 |     0.0 → 0.0 |   300.1 → 300.1 | 2477 → 2477 | 2477 → 2477 |  11.1 → 9.8 | 33.5 → 30.3 |
| warm overview   |    4 → 2 |     1.2 → 0.6 |     0.0 → 0.0 | 1618.7 → 1312.8 | 2477 → 2477 | 2477 → 2477 | 12.2 → 10.4 | 45.2 → 38.2 |
| Grand Central   |    7 → 9 | 743.9 → 411.9 | 741.8 → 409.3 | 2900.0 → 1759.0 | 5163 → 1093 | 5163 → 1093 |  14.1 → 6.3 |  29.5 → 5.7 |
| unseen pan      |    0 → 4 |    0.0 → 52.4 |    0.0 → 51.2 |     0.0 → 312.8 |  5163 → 224 |  5163 → 224 |  14.2 → 7.4 |  42.3 → 8.4 |
| return pan      |    0 → 0 |     0.0 → 0.0 |     0.0 → 0.0 |       0.0 → 0.0 | 5163 → 1093 | 5163 → 1093 |  14.3 → 8.4 | 55.4 → 11.3 |
| zoom out        |    1 → 5 | 353.4 → 155.4 | 353.1 → 153.9 |  1370.3 → 990.2 | 4738 → 1955 | 4738 → 1955 |  6.4 → 11.8 | 27.9 → 18.3 |
| zoom in         |    1 → 0 |     0.3 → 0.0 |     0.0 → 0.0 |  1580.6 → 342.5 | 5163 → 1093 | 5163 → 1093 |  6.7 → 13.7 | 50.7 → 24.1 |
| station         |    0 → 0 |     0.0 → 0.0 |     0.0 → 0.0 |       0.0 → 0.0 | 5167 → 1320 | 5167 → 1320 |  6.9 → 15.0 | 54.8 → 27.8 |
| service         |    2 → 2 | 142.0 → 142.0 | 141.4 → 141.4 |   653.3 → 653.3 | 2173 → 2173 | 2173 → 2173 |  9.1 → 10.1 | 63.8 → 33.5 |
| Newark Penn     |    4 → 2 |     1.2 → 0.6 |     0.0 → 0.0 | 2899.2 → 1277.9 |  5163 → 351 |  5163 → 351 | 11.4 → 14.2 | 43.0 → 37.1 |
| Hicksville      |    4 → 6 |    1.2 → 24.2 |    0.0 → 22.5 | 2899.2 → 1188.6 |   5163 → 71 |   5163 → 71 | 15.2 → 14.6 | 57.8 → 13.8 |
| diagram         |    4 → 5 |   60.2 → 33.9 |   59.0 → 32.4 | 1830.7 → 1314.6 | 4447 → 1763 | 4447 → 1763 | 16.7 → 18.8 | 74.6 → 21.1 |

### Cloudflare

| Action          | Requests |      Transfer |       Encoded |         Decoded |      Active |      Mounted |     JS heap |   Blink heap |
| --------------- | -------: | ------------: | ------------: | --------------: | ----------: | -----------: | ----------: | -----------: |
| overview        |    6 → 6 | 335.4 → 299.2 | 333.7 → 297.5 | 1319.3 → 1013.5 | 2006 → 2006 |  2006 → 2006 |   5.1 → 4.5 |    6.8 → 6.8 |
| cold projection |    2 → 2 | 403.1 → 403.1 | 402.5 → 402.5 | 1122.6 → 1122.6 | 2571 → 2571 |  4577 → 4577 |   5.7 → 5.0 |  12.7 → 12.7 |
| warm projection |    0 → 0 |     0.0 → 0.0 |     0.0 → 0.0 |       0.0 → 0.0 | 2006 → 2006 |  4577 → 4577 |   5.2 → 5.3 |  12.8 → 12.8 |
| cold zone       |    3 → 3 | 119.3 → 113.9 | 118.4 → 113.0 |   312.8 → 267.9 |   995 → 995 |  5572 → 5572 |   9.1 → 7.8 |  17.0 → 17.7 |
| warm zone       |    0 → 0 |     0.0 → 0.0 |     0.0 → 0.0 |       0.0 → 0.0 | 2006 → 2006 |  6710 → 6710 |  10.5 → 8.5 |  21.3 → 21.3 |
| warm overview   |    6 → 6 | 335.4 → 299.2 | 333.7 → 297.5 | 1319.3 → 1013.5 | 2006 → 2006 |  2006 → 2006 | 12.5 → 11.4 |  27.0 → 27.0 |
| Grand Central   |   7 → 11 | 679.9 → 430.2 | 677.9 → 427.0 | 3004.6 → 1802.6 | 5408 → 1415 |  5408 → 1415 |  6.3 → 16.4 |  20.4 → 33.9 |
| unseen pan      |    0 → 4 |    0.0 → 38.4 |    0.0 → 37.2 |     0.0 → 235.8 |  5408 → 341 |   7414 → 341 |   6.4 → 7.8 |   27.6 → 8.2 |
| return pan      |    0 → 0 |     0.0 → 0.0 |     0.0 → 0.0 |       0.0 → 0.0 | 5408 → 1415 |  7414 → 1415 |   6.5 → 7.8 |   35.0 → 9.7 |
| zoom out        |    1 → 7 | 321.7 → 197.5 | 321.4 → 195.5 | 1580.6 → 1287.5 | 5163 → 2023 |  7169 → 2023 |  7.0 → 12.1 |  63.8 → 17.8 |
| zoom in         |    0 → 0 |     0.0 → 0.0 |     0.0 → 0.0 |       0.0 → 0.0 | 5408 → 1415 |  7414 → 1415 |  7.1 → 12.2 |  83.2 → 21.7 |
| station         |    1 → 0 |    52.9 → 0.0 |    52.6 → 0.0 |     539.1 → 0.0 | 5412 → 1356 | 10124 → 1356 |  7.4 → 13.8 |  97.7 → 25.1 |
| service         |    2 → 2 | 191.0 → 190.9 | 190.4 → 190.3 | 1228.3 → 1228.3 | 3124 → 3124 |  7836 → 3124 |  9.9 → 15.9 | 107.9 → 32.6 |
| Newark Penn     |   7 → 11 | 680.3 → 366.9 | 678.3 → 363.7 | 3004.6 → 1321.7 |  5408 → 392 |   5408 → 392 |   7.3 → 7.9 |   21.9 → 4.8 |
| Hicksville      |   7 → 11 | 680.3 → 345.0 | 678.3 → 341.7 | 3004.6 → 1174.7 |   5408 → 73 |    5408 → 73 | 11.4 → 12.5 |   40.4 → 7.8 |
| diagram         |   7 → 16 | 388.1 → 368.1 | 386.0 → 363.4 | 1858.4 → 1561.6 | 4708 → 2135 |  4708 → 2135 |  7.3 → 13.2 |  18.7 → 19.8 |
