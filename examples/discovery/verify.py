"""Check every recorded UTC day number independently with the Python calendar."""
import datetime as dt
import json
from hashlib import sha256
from pathlib import Path

folder = Path(__file__).resolve().parent
if not __debug__:
    raise RuntimeError("Run Python without -O")
def verify(file, expected):
    raw = json.loads(file.read_text())
    times = [dt.datetime.fromisoformat(s.replace("Z","+00:00")) for s in raw['instants']]
    days = [dt.datetime(2024,1,1,tzinfo=dt.timezone.utc)+dt.timedelta(days=i,minutes=m)
            for i in range(731) for m in [15,1425]]
    assert times == days
    assert len(raw['isolated']) == len({r['zone'] for r in raw['isolated']}) == 14
    counts = {}
    for row in raw['isolated']:
        assert row['field']=='j' and row['api']=='default.utc()'
        values = row['values']
        assert len(values)==len(times)
        counts[row['zone']]=sum(s!=t.strftime('%j') for s,t in zip(values,times))
    assert counts==expected
    print(file.name, sum(counts.values()),'wrong out of',len(counts)*len(times))

for phase,total in [('before',2926),('after',0)]:
    report = json.loads((folder/(phase+'.json')).read_text())
    hit,=report['findings']
    assert hit['disagreements']==total and hit['checks']==20468
    verify(folder/('raw-'+phase+'.json'), hit['byZone'])

# Confirm the submitted source is identical to the checked candidate.
def recorded(filename):
    return json.loads((folder/filename).read_text())

pr=recorded('pull-request.json')
submitted=recorded('submitted.json')
assert submitted['target']['revision']==pr['headRefOid']
assert submitted['recheckOf']==pr['baseRefOid']==recorded('before.json')['target']['revision']
assert submitted['target']['hashes']==recorded('after.json')['target']['hashes']
assert submitted['findings']==recorded('after.json')['findings']
assert not submitted['errors']
print('Verified PR',pr['number'],pr['headRefOid'])

# Keep the replay tied to its actual source, even in a GitHub source archive.
root = folder.parents[1]
probes = ('discover.mjs', 'lib/calendar.mjs', 'lib/format-worker.mjs',
          'lib/detection.mjs', 'lib/dates.mjs', 'lib/workflow.mjs')
digests = {name: sha256((root / name).read_bytes()).hexdigest() for name in probes}
for snapshot in ('before.json', 'after.json', 'submitted.json'):
    assert recorded(snapshot)['probeHashes'] == digests, snapshot
print('Verified the six probe source files against all three runs')
