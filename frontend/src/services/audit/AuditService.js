import axios from 'axios';

class AuditService {
    constructor() {
        this.eventQueue = [];
        this.correlationId = this.generateUUID();
        this.deviceId = this.getOrCreateDeviceId();
        this.batchInterval = 5000; // 5 seconds
        this.timerId = null;

        // Auto-start the batch processor
        this.startBatchProcessor();

        // Ensure we send remaining logs on tab close
        window.addEventListener('beforeunload', () => {
            this.flushQueue(true);
        });
    }

    generateUUID() {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            var r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        });
    }

    getOrCreateDeviceId() {
        let deviceId = localStorage.getItem('kth_device_id');
        if (!deviceId) {
            deviceId = this.generateUUID();
            localStorage.setItem('kth_device_id', deviceId);
        }
        return deviceId;
    }

    getDeviceInfo() {
        return {
            userAgent: navigator.userAgent,
            language: navigator.language,
            screen: `${window.screen.width}x${window.screen.height}`,
            deviceId: this.deviceId
        };
    }

    logEvent(eventCategory, eventAction, elementIdentifier = null, metadata = {}) {
        const event = {
            correlation_id: this.correlationId,
            timestamp: new Date().toISOString(),
            event_category: eventCategory,
            event_action: eventAction,
            element_identifier: elementIdentifier,
            route: window.location.pathname,
            event_metadata: {
                ...metadata,
                deviceInfo: this.getDeviceInfo()
            }
        };

        this.eventQueue.push(event);
    }

    startBatchProcessor() {
        if (this.timerId) return;
        this.timerId = setInterval(() => {
            this.flushQueue(false);
        }, this.batchInterval);
    }

    async flushQueue(isUnloading = false) {
        if (this.eventQueue.length === 0) return;

        // Copy and clear the queue immediately
        const eventsToSend = [...this.eventQueue];
        this.eventQueue = [];

        try {
            // Using a plain fetch/axios outside of the main axios instance to avoid circular interceptor loops
            if (isUnloading && navigator.sendBeacon) {
                // sendBeacon is better for unload events, but it requires form data or string
                const blob = new Blob([JSON.stringify(eventsToSend)], { type: 'application/json' });
                navigator.sendBeacon('/api/audit/batch', blob); // Using relative URL to inherit protocol/domain
            } else {
                // Use fetch with keepalive for modern reliable unload delivery
                await fetch('/api/audit/batch', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify(eventsToSend),
                    keepalive: isUnloading
                });
            }
        } catch (error) {
            console.error('Failed to send audit logs', error);
            // Re-queue on failure if not unloading
            if (!isUnloading) {
                this.eventQueue = [...eventsToSend, ...this.eventQueue];
            }
        }
    }
}

export const auditService = new AuditService();
