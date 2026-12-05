"""Download mapped street lamps on the UC Berkeley campus from OpenStreetMap.

Writes dist/data/street-lamps.json. Data (c) OpenStreetMap contributors, ODbL.
Usage: python3 browser/fetch_street_lamps.py
"""
import json
import pathlib
import time
import urllib.parse
import urllib.request

BBOX = (37.866, -122.268, 37.879, -122.249)  # south, west, north, east
OUT = pathlib.Path(__file__).resolve().parent / 'dist' / 'data' / 'street-lamps.json'
QUERY = '[out:json][timeout:60];node["highway"="street_lamp"](%s,%s,%s,%s);out;' % BBOX


def main():
    body = urllib.parse.urlencode({'data': QUERY}).encode()
    req = urllib.request.Request('https://overpass-api.de/api/interpreter', body,
                                 headers={'User-Agent': 'BerkeleyCampusWalks/1.0 (CS180 class project)'})
    nodes = json.load(urllib.request.urlopen(req, timeout=90))['elements']
    lamps = sorted([round(n['lat'], 7), round(n['lon'], 7)] for n in nodes)
    OUT.write_text(json.dumps({
        'source': 'OpenStreetMap highway=street_lamp via Overpass API',
        'license': 'ODbL, (c) OpenStreetMap contributors',
        'fetched': time.strftime('%Y-%m-%d'),
        'lamps': lamps,
    }, separators=(',', ':')))
    print(f'wrote {OUT} with {len(lamps)} lamps')


if __name__ == '__main__':
    main()
