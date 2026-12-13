import sys

with open('frontend/src/components/HistorySession.jsx', 'r', encoding='utf-8') as f:
    lines = f.readlines()

start_idx = -1
for i, line in enumerate(lines):
    if 'return (' in line:
        if i + 1 < len(lines) and 'className="py-6 px-4' in lines[i+1]:
            start_idx = i + 1
            break

if start_idx != -1:
    end_idx = -1
    for i in range(start_idx, len(lines)):
        if '{/* Reconciliation History Dashboard View */}' in lines[i]:
            end_idx = i
            break
    
    if end_idx != -1:
        # Delete from start_idx to end_idx inclusive
        del lines[start_idx:end_idx+1]

        # Now find the last `</div>` before `);`
        for i in range(len(lines)-1, -1, -1):
            if '</div>' in lines[i]:
                lines[i] = lines[i].replace('</div>', '</>')
                break
        
        with open('frontend/src/components/HistorySession.jsx', 'w', encoding='utf-8') as f:
            f.writelines(lines)
        print('Successfully modified HistorySession.jsx')
    else:
        print('Could not find end_idx')
else:
    print('Could not find start_idx')
