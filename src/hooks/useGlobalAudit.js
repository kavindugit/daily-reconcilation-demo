import { useEffect } from 'react';
import axios from 'axios';
import { auditService } from '../services/audit/AuditService';

export const useGlobalAudit = () => {
    useEffect(() => {
        // Log Page Load
        auditService.logEvent('UI_INTERACTION', 'PAGE_LOAD');

        // Setup Axios Interceptor
        const requestInterceptor = axios.interceptors.request.use(
            (config) => {
                // Attach correlation ID to every outgoing request
                config.headers['X-Correlation-ID'] = auditService.correlationId;
                return config;
            },
            (error) => {
                return Promise.reject(error);
            }
        );

        const responseInterceptor = axios.interceptors.response.use(
            (response) => response,
            (error) => {
                // Log failed API requests globally
                if (error.config) {
                    auditService.logEvent('DATA_ACCESS', 'API_FAILURE', error.config.url, {
                        method: error.config.method,
                        status: error.response?.status,
                        errorMessage: error.message,
                        responseBody: error.response?.data
                    });
                }
                return Promise.reject(error);
            }
        );

        // Global click listener for un-instrumented buttons
        const handleClick = (e) => {
            const target = e.target.closest('button');
            if (target) {
                const buttonText = target.innerText || target.getAttribute('aria-label') || 'Unknown Button';
                const buttonId = target.id || 'No ID';
                // Don't log if the button has a specific data-audit-ignore attribute
                if (!target.hasAttribute('data-audit-ignore')) {
                    auditService.logEvent('UI_INTERACTION', 'BUTTON_CLICK', buttonText, { id: buttonId });
                }
            }
        };

        document.addEventListener('click', handleClick);

        return () => {
            axios.interceptors.request.eject(requestInterceptor);
            axios.interceptors.response.eject(responseInterceptor);
            document.removeEventListener('click', handleClick);
        };
    }, []);
};
