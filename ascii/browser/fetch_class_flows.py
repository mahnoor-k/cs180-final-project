#!/usr/bin/env python3
"""Build dist/data/class-flows.json from the public UC Berkeley class schedule.

Scrapes https://classes.berkeley.edu (no key needed) for one term. It keeps
in-person sections that meet in a building drawn in the game, reads each
section's enrolled count from its detail page, and writes a compact meeting list.
The browser turns that list into arrival and departure pulses (traffic.js).

    python3 ascii/browser/fetch_class_flows.py                      # Fall 2026
    python3 ascii/browser/fetch_class_flows.py --term 8589 --label "Spring 2027"

Term ids are the `term:NNNN` facet values on the class search page.
Pages are cached under ascii/.class-cache, so re-runs are cheap.
"""
import argparse
import concurrent.futures as cf
import hashlib
import html
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.class-cache'
OUT = ROOT / 'browser' / 'dist' / 'data' / 'class-flows.json'
SITE = 'https://classes.berkeley.edu'
PER_PAGE = 18

# Schedule room prefixes -> building names in data/life.json. None marks
# buildings that exist but sit outside the drawn campus (e.g. Soda, Tolman).
BUILDINGS = {
    'Wheeler': 'Wheeler Hall', 'Dwinelle': 'Dwinelle Hall', 'Valley Life Sciences': 'Valley Life Sciences Building',
    'Evans': 'Evans Hall', 'Li Ka Shing': 'Li Ka Shing Center', 'Hearst Mining': 'Hearst Memorial Mining Building',
    'Hearst Memorial Mining': 'Hearst Memorial Mining Building', 'Cory': 'Cory Hall', 'Pimentel': 'Pimentel Hall',
    'Latimer': 'Latimer Hall', 'Hildebrand': 'Hildebrand Hall', 'Stanley': 'Stanley Hall', 'Barker': 'Barker Hall',
    'Koshland': 'Koshland Hall', 'Mulford': 'Mulford Hall', 'Morgan': 'Morgan Hall', 'Giannini': 'Giannini Hall',
    'Hilgard': 'Hilgard Hall', 'Wellman': 'Wellman Hall', 'Haviland': 'Haviland Hall',
    'Moffitt Library': 'Moffitt Undergraduate Library', 'Moffitt': 'Moffitt Undergraduate Library',
    'Doe Library': 'Doe Memorial Library', 'Doe': 'Doe Memorial Library', 'Morrison Library': 'Doe Memorial Library',
    'Social Sciences Building': 'Social Sciences Building', 'Social Sciences': 'Social Sciences Building',
    'Anthro/Art Practice Bldg': 'Anthropology and Art Practice Building', 'Kroeber': 'Anthropology and Art Practice Building',
    'Anthropology and Art Practice': 'Anthropology and Art Practice Building',
    'Chou Hall': 'Chou Hall (North Academic Building)', 'Chou': 'Chou Hall (North Academic Building)',
    'Cheit Hall': 'Earl F. Cheit Hall', 'Cheit': 'Earl F. Cheit Hall', 'Hertz': 'Hertz Hall', 'Morrison': 'Morrison Hall',
    'Zellerbach Playhouse': 'Zellerbach Playhouse', 'Zellerbach': 'Zellerbach Hall',
    'Bauer Wurster': 'Bauer Wurster Hall', 'Wurster': 'Bauer Wurster Hall', 'Lewis': 'Lewis Hall', 'Hesse': 'Hesse Hall',
    'Davis': 'Davis Hall', "O'Brien": "O'Brien Hall", 'McLaughlin': 'McLaughlin Hall', 'Sutardja Dai': 'Sutardja Dai Hall (CITRIS)',
    'McCone': 'McCone Hall', 'Physics Building': 'Physics North & Physics South', 'Physics': 'Physics North & Physics South',
    'Birge': 'Physics North & Physics South', 'LeConte': 'Physics North & Physics South', 'Campbell': 'Campbell Hall',
    'Giauque': 'Giauque Hall', 'Gilman': 'Gilman Hall', 'Tan': 'Tan Hall', 'Minor Addition': 'Minor Hall Addition', 'Minor': 'Minor Hall',
    'Weill': 'Weill Hall', 'Donner Lab': 'Donner Laboratory', 'Donner': 'Donner Laboratory',
    'Genetics & Plant Bio': 'Genetics and Plant Biology', 'Genetics and Plant Biology': 'Genetics and Plant Biology',
    'Stephens': 'Stephens Hall', 'South Hall': 'South Hall', 'California': 'California Hall', 'Durant': 'Durant Hall',
    'Sproul': 'Sproul Hall', 'Philosophy Hall': 'Philosophy Hall', 'Hearst Field Annex': 'Hearst Field Annex',
    'Hearst Gym': 'Hearst Memorial Gymnasium', 'Hearst Memorial Gym': 'Hearst Memorial Gymnasium',
    'Hearst Memorial Gymnasium': 'Hearst Memorial Gymnasium', 'Haas Pavilion': 'Haas Pavilion',
    'Recreational Sports Fac': 'Recreational Sports Facility', 'Recreational Sports Facility': 'Recreational Sports Facility',
    'Law Building': 'The Law Building', 'Berkeley Law': 'The Law Building', 'Law': 'The Law Building', 'Simon': 'Simon Hall',
    'Bechtel Engineering Center': 'Grimes Engineering Center', 'Grimes Engineering Center': 'Grimes Engineering Center',
    'Hargrove Music Library': 'Hargrove Music Library', 'East Asian Library': 'C V Starr East Asian Library',
    'Bancroft Library': 'Bancroft Library', 'Gateway': 'The Gateway', 'The Gateway Building': 'The Gateway', 'Joan and Sanford I. Weill': 'Weill Hall',
    'Undergrad Academic Bldg': 'Undergraduate Academic Building', 'North Gate': 'North Gate Hall', 'Hearst Pool': 'Hearst Memorial Gymnasium',
    'Rec Sports Facility': 'Recreational Sports Facility', 'RSF Fieldhouse': 'Recreational Sports Facility', '2251 College': '2251 College Building (Archaeological Research Facility)', 'Undergraduate Academic Building': 'Undergraduate Academic Building',
    'Blum Hall': 'Blum Hall', 'Blum': 'Blum Hall', 'Calvin Lab': 'Calvin Laboratory', 'Calvin': 'Calvin Laboratory',
    'Senior Hall': 'Senior Hall', 'MLK Student Union': 'Martin Luther King Jr. Student Union',
    'Martin Luther King Jr. Student Union': 'Martin Luther King Jr. Student Union', 'Eshleman': 'Eshleman Hall',
    'Chavez': 'César E. Chavez Student Center', 'Kleeberger Field House': 'Kleeberger Field House',
    'Spieker Aquatics Complex': 'Spieker Aquatics Complex', 'Bancroft Studio': 'Bancroft Dance Studio',
    'Soda': None, 'Etcheverry': None, 'Jacobs Hall': None, 'Jacobs': None, 'Barrows': None, 'Haas': None, 'Tolman': None,
    'Berkeley Way West': None,
}
DAYS = {'Su': 0, 'Mo': 1, 'Tu': 2, 'We': 3, 'Th': 4, 'Fr': 5, 'Sa': 6}


CACHE_ONLY = False
# Typical section sizes, used only when a detail page could not be read.
FALLBACK_SIZE = {'LEC': 60, 'SEM': 15, 'DIS': 22, 'LAB': 20, 'STD': 15}


def get(url, tries=4):
    key = CACHE / (hashlib.sha1(url.encode()).hexdigest() + '.html')
    if key.exists():
        return key.read_text()
    if CACHE_ONLY:
        return ''
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'BerkeleyCampusWalks/1.0 (CS180 class project)'})
            page = urllib.request.urlopen(req, timeout=40).read().decode('utf-8', 'replace')
            key.write_text(page)
            return page
        except Exception as error:  # noqa: BLE001 - retried, then reported and skipped
            if attempt == tries - 1:
                print('failed', url, error, file=sys.stderr)
                return ''
            time.sleep(1.5 * (attempt + 1))


def text(fragment):
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', fragment))).strip()


def building_for(room):
    """Longest matching prefix; '' when the room is unknown, None when known but off-map."""
    best = None
    for prefix, name in BUILDINGS.items():
        if (room == prefix or room.startswith(prefix + ' ')) and (best is None or len(prefix) > len(best[0])):
            best = (prefix, name)
    return best[1] if best else ''


def minutes(clock):
    m = re.match(r'(\d+):(\d+)\s*([ap]m)', clock.strip(), re.I)
    if not m:
        return None
    return (int(m.group(1)) % 12 + (12 if m.group(3).lower() == 'pm' else 0)) * 60 + int(m.group(2))


def parse_listing(page):
    sections = []
    for block in page.split('<article data-history-node-id=')[1:]:
        link = re.search(r'<a href="(/content/[^"]+)">\s*<span class="st--section-name">([^<]+)</span>\s*'
                         r'<span class="st--section-count">[^<]*</span>\s*-\s*<span class="st--section-code">([^<]+)</span>', block)
        if not link:
            continue
        mode = re.search(r'Instruction Mode:</strong>\s*<span[^>]*>([^<]+)', block)
        meetings = []
        for body in block.split('<div class="st--meeting-details">')[1:]:
            body = body.split('st--section-info-wrapper')[0]
            days = re.search(r'st--meeting-days">.*?<span>([^<]*)</span>', body, re.S)
            clock = re.search(r'st--meeting-time">.*?<span>([^<]*)</span>', body, re.S)
            room = re.search(r'st--location">(.*?)</div>', body, re.S)
            if not (days and clock and room):
                continue
            span = [minutes(part) for part in clock.group(1).split('-')]
            if len(span) != 2 or None in span:
                continue
            end = span[1] + (1 if span[1] % 10 == 9 else 0)  # "1:00-1:59 pm" ends on the hour
            meetings.append({'days': [DAYS[d] for d in re.findall(r'Su|Mo|Tu|We|Th|Fr|Sa', days.group(1))],
                             'start': span[0], 'end': end, 'room': text(room.group(1))})
        sections.append({'url': link.group(1), 'course': text(link.group(2)), 'kind': text(link.group(3)),
                         'mode': text(mode.group(1)) if mode else '', 'meetings': meetings})
    return sections


def enrolled(url):
    page = get(SITE + url)
    m = re.search(r'"enrollmentStatus":\{.*?"enrolledCount":(\d+).*?"maxEnroll":(\d+)', page)
    return (int(m.group(1)), int(m.group(2))) if m else (None, None)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--term', default='8588')
    ap.add_argument('--label', default='Fall 2026')
    ap.add_argument('--workers', type=int, default=6)
    ap.add_argument('--cache-only', action='store_true', help='use cached pages only; estimate sizes for the rest')
    args = ap.parse_args()
    global CACHE_ONLY
    CACHE_ONLY = args.cache_only
    CACHE.mkdir(parents=True, exist_ok=True)

    first = get(f'{SITE}/search/class?f%5B0%5D=term%3A{args.term}&page=0')
    total = int(re.search(rf'data-drupal-facet-item-value="{args.term}" data-drupal-facet-item-count="(\d+)"', first).group(1))
    pages = (total + PER_PAGE - 1) // PER_PAGE
    print(f'{args.label}: {total} sections over {pages} pages', file=sys.stderr)
    urls = [f'{SITE}/search/class?f%5B0%5D=term%3A{args.term}&page={n}' for n in range(pages)]
    with cf.ThreadPoolExecutor(args.workers) as pool:
        listings = list(pool.map(get, urls))
    sections = {s['url']: s for page in listings for s in parse_listing(page)}
    print(f'parsed {len(sections)} sections', file=sys.stderr)

    unknown, keep = {}, []
    for s in sections.values():
        if 'person' not in s['mode'].lower():
            continue
        meets = []
        for m in s['meetings']:
            building = building_for(m['room'])
            if not building:
                if building == '':
                    unknown[m['room']] = unknown.get(m['room'], 0) + 1
                continue
            if m['days'] and m['end'] > m['start']:
                meets.append((building, m))
        if meets:
            keep.append((s, meets))
    print(f'{len(keep)} in-person sections meet in drawn buildings; fetching enrollment', file=sys.stderr)
    with cf.ThreadPoolExecutor(args.workers) as pool:
        counts = list(pool.map(lambda pair: enrolled(pair[0]['url']), keep))

    buildings = sorted({b for _, meets in keep for b, _ in meets})
    index = {b: i for i, b in enumerate(buildings)}
    meetings, estimated = [], 0
    for (s, meets), (count, cap) in zip(keep, counts):
        if count is None:
            estimated += 1
        people = count if count is not None else FALLBACK_SIZE.get(s['kind'], 20)
        if people <= 0:
            continue
        for building, m in meets:
            mask = sum(1 << d for d in m['days'])
            meetings.append([index[building], mask, m['start'], m['end'], people, f"{s['course']} {s['kind']}"])
    meetings.sort(key=lambda row: (row[2], row[0]))
    OUT.write_text(json.dumps({
        'term': args.label,
        'source': 'classes.berkeley.edu public schedule: in-person sections and enrolled counts',
        'fetched': time.strftime('%Y-%m-%d'),
        'buildings': buildings,
        'meetings': meetings,
    }, separators=(',', ':')))
    print(f'wrote {OUT} with {len(meetings)} meetings in {len(buildings)} buildings ({estimated} sections without an enrolled count used typical sizes)', file=sys.stderr)
    top = sorted(unknown.items(), key=lambda kv: -kv[1])[:30]
    print('unrecognised rooms (skipped):', top, file=sys.stderr)


if __name__ == '__main__':
    main()
