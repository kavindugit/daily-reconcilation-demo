import json
with open('history_response.json') as f:
    data = json.load(f)
for d in data:
    if d.get('submission_status') == 'PENDING':
        print(f"{d.get('date')} {d.get('sbu')} {d.get('status')} {d.get('submission_status')}")
