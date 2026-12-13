import requests
import json
import os
from PIL import Image

# Create a dummy image
img = Image.new('RGB', (100, 50), color = (73, 109, 137))
img.save('dummy_slip.jpg')

url = "http://localhost:8000/api/ocr/extract-bulk"

# Simulate the FormData from frontend
data = {
    'existing_hashes': '[]',
    'expected_total': '1000',
    'current_ocr_total': '0',
    'payment_method': 'cash'
}

files = [
    ('files', ('dummy_slip.jpg', open('dummy_slip.jpg', 'rb'), 'image/jpeg'))
]

try:
    print(f"Testing {url} ...")
    response = requests.post(url, data=data, files=files)
    print(f"Status: {response.status_code}")
    print(f"Response: {json.dumps(response.json(), indent=2)}")
except Exception as e:
    print(f"Error: {e}")
finally:
    for _, file_tuple in files:
        file_tuple[1].close()
    if os.path.exists('dummy_slip.jpg'):
        os.remove('dummy_slip.jpg')
