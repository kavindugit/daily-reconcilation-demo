class DummyScheduler:
    def start(self):
        print("Dummy scheduler started (automation disabled).")
        
    def shutdown(self):
        print("Dummy scheduler shutdown.")

def start_scheduler():
    return DummyScheduler()

def reload_scheduler():
    pass
