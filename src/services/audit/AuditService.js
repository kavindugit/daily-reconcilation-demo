class AuditService {
  constructor() {
    this.eventQueue = [];
    this.correlationId = this.generateUUID();
    this.deviceId = null;
    this.batchInterval = 5000;
    this.timerId = null;

    if (typeof window !== 'undefined') {
      this.deviceId = this.getOrCreateDeviceId();
      this.startBatchProcessor();
      window.addEventListener('beforeunload', () => {
        this.flushQueue(true);
      });
    }
  }

  generateUUID() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  getOrCreateDeviceId() {
    if (typeof window === 'undefined') return 'ssr';
    try {
      let deviceId = localStorage.getItem('demo_device_id');
      if (!deviceId) {
        deviceId = this.generateUUID();
        localStorage.setItem('demo_device_id', deviceId);
      }
      return deviceId;
    } catch {
      return this.generateUUID();
    }
  }

  getDeviceInfo() {
    if (typeof window === 'undefined') return {};
    return {
      userAgent: navigator.userAgent,
      language: navigator.language,
      screen: `${window.screen.width}x${window.screen.height}`,
      deviceId: this.deviceId,
    };
  }

  logEvent(eventCategory, eventAction, elementIdentifier = null, metadata = {}) {
    if (typeof window === 'undefined') return;
    const event = {
      correlation_id: this.correlationId,
      timestamp: new Date().toISOString(),
      event_category: eventCategory,
      event_action: eventAction,
      element_identifier: elementIdentifier,
      route: window.location.pathname,
      event_metadata: {
        ...metadata,
        deviceInfo: this.getDeviceInfo(),
      },
    };
    this.eventQueue.push(event);
  }

  startBatchProcessor() {
    if (typeof window === 'undefined' || this.timerId) return;
    this.timerId = setInterval(() => {
      this.flushQueue(false);
    }, this.batchInterval);
  }

  async flushQueue(isUnloading = false) {
    if (typeof window === 'undefined' || this.eventQueue.length === 0) return;

    const eventsToSend = [...this.eventQueue];
    this.eventQueue = [];

    try {
      if (isUnloading && navigator.sendBeacon) {
        const blob = new Blob([JSON.stringify(eventsToSend)], { type: 'application/json' });
        navigator.sendBeacon('/api/audit/batch', blob);
      } else {
        await fetch('/api/audit/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(eventsToSend),
          keepalive: isUnloading,
        });
      }
    } catch (error) {
      console.error('Failed to send audit logs', error);
      if (!isUnloading) {
        this.eventQueue = [...eventsToSend, ...this.eventQueue];
      }
    }
  }
}

export const auditService = new AuditService();
