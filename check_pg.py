import json
import subprocess

def query_db():
    cmd = 'docker exec kth_postgres_db psql -U kth_admin -d kth_automation_db -t -c "SELECT row_to_json(session_data) FROM sales_reconciliation_sessions ORDER BY created_at DESC LIMIT 10;"'
    result = subprocess.run(cmd, shell=True, capture_output=True, text=True)
    lines = result.stdout.strip().split('\n')
    for line in lines:
        line = line.strip()
        if not line:
            continue
        try:
            d = json.loads(line)
            print(f"{d.get('date')} {d.get('sbu')} | STATUS: {d.get('status')} | SUBMISSION: {d.get('submission_status')}")
        except:
            pass

query_db()
