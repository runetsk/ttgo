import { useCallback, useEffect, useRef, useState } from 'react';
import { traceability } from '../api';
import { useWebSocket } from './useWebSocket';
import { useSubscription } from './useSubscription';

export function usePropertyMatrixRefresh(onUpdate) {
    const { registerRefresh, unregisterRefresh } = useWebSocket();
    const [failed, setFailed] = useState(false);
    const pending = useRef(null);
    const refresh = useCallback(() => {
        pending.current?.abort();
        const controller = new AbortController();
        pending.current = controller;
        traceability.getMatrix({ signal: controller.signal }).then(matrix => {
            if (controller.signal.aborted) return;
            onUpdate(matrix);
            setFailed(false);
        }).catch(() => {
            if (!controller.signal.aborted) setFailed(true);
        });
    }, [onUpdate]);
    useEffect(() => {
        const key = Symbol('property summary');
        registerRefresh(key, refresh);
        return () => {
            pending.current?.abort();
            unregisterRefresh(key);
        };
    }, [refresh, registerRefresh, unregisterRefresh]);
    useSubscription('properties:*', refresh, { debounceMs: 150 });
    return failed && <div role="alert">Evidence refresh failed. Showing previous results. <button type="button" onClick={refresh}>Retry evidence</button></div>;
}
