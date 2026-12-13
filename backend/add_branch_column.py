import sys
import os
from sqlalchemy import text
from app.database import engine

def add_branch_column():
    print("Attempting to add 'branch' column to 'cancel_mismatch_queue' table...")
    try:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE cancel_mismatch_queue ADD COLUMN branch VARCHAR(50);"))
        print("✅ Successfully added 'branch' column!")
    except Exception as e:
        print("❌ Failed to add column. It might already exist, or the database connection failed.")
        print(f"Error details: {e}")

if __name__ == "__main__":
    add_branch_column()
