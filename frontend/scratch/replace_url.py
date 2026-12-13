import os

src_dir = r"f:\SLT\kth_automation\frontend\src"

count = 0
for root, _, files in os.walk(src_dir):
    for file in files:
        if file.endswith(".jsx") or file.endswith(".js"):
            file_path = os.path.join(root, file)
            with open(file_path, "r", encoding="utf-8") as f:
                content = f.read()
            
            if "http://localhost:8000/api" in content:
                new_content = content.replace("http://localhost:8000/api", "/api")
                with open(file_path, "w", encoding="utf-8") as f:
                    f.write(new_content)
                count += 1
                print(f"Updated {file}")

print(f"Total files updated: {count}")
