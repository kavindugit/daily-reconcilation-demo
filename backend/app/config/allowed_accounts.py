"""
Single source of truth for all authorized bank account numbers per branch and payment method.

To add or update an account:
  1. Edit ONLY this file.
  2. Restart the backend server.
  3. The frontend, reconciliation validator, and OCR AI prompt will all pick up the change automatically.
"""

ALLOWED_ACCOUNTS = {
    "borella": {
        "card": ["001000000010539"],
        "cash": ["000411003446"],
        "amex": ["9170364194","9170357651"]
    },
    "maradana": {
        "card": ["001000000010540"],
        "cash": ["000411003468"],
        "amex": ["9170364160"]
    },
    "panchikawaththa": {
        "card": ["3093739"],
        "cash": ["000410028034", "000411004935"],
        "amex": ["9170364160"]
    },
    "spareparts": {
        "card": ["1000000007663"],
        "cash": ["000410027259"],
        "amex": ["9170364194","9170357651"]
    }
}
