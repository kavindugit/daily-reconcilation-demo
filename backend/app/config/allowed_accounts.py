"""
Authorized bank account numbers per branch and payment method.

DEMO BUILD: every number below is FICTIONAL. They exist only so the demo's
account validation, OCR prompt and seeded slips have something consistent to use.
"""

ALLOWED_ACCOUNTS = {
    "borella": {
        "card": ["001000000090011"],
        "cash": ["000400000111"],
        "amex": ["9100000011", "9100000012"]
    },
    "maradana": {
        "card": ["001000000090022"],
        "cash": ["000400000222"],
        "amex": ["9100000021"]
    },
    "panchikawaththa": {
        "card": ["9900033"],
        "cash": ["000400000333", "000400000334"],
        "amex": ["9100000031"]
    },
    "spareparts": {
        "card": ["1000000090044"],
        "cash": ["000400000444"],
        "amex": ["9100000041", "9100000042"]
    }
}
