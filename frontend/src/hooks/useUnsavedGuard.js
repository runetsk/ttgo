import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useBlocker, useOutletContext } from 'react-router-dom';
import { shouldBlockNavigation } from '../utils/saveBar';

// useUnsavedGuard warns before unsaved changes are lost: the browser's own prompt on close or
// reload, and a confirm on every router navigation (links, navigate(), Back/Forward, #hash
// links). A #hash typed into the address bar is outside the router; SettingsPage asks for that.
function useReloadGuard(dirty) {
    useEffect(() => {
        if (!dirty) return undefined;
        const onBeforeUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => window.removeEventListener('beforeunload', onBeforeUnload);
    }, [dirty]);
}

function useNavigationGuard(getMessage) {
    const prompt = useRef('');
    const shouldBlock = useCallback(({ currentLocation, nextLocation }) => {
        prompt.current = getMessage();
        return shouldBlockNavigation({ dirty: !!prompt.current, from: currentLocation, to: nextLocation });
    }, [getMessage]);
    const blocker = useBlocker(shouldBlock);
    useEffect(() => {
        if (blocker.state !== 'blocked') return;
        if (window.confirm(prompt.current)) blocker.proceed();
        else blocker.reset();
    }, [blocker]);
}

export function useUnsavedGuard(dirty, message) {
    useReloadGuard(dirty);
    useNavigationGuard(useCallback(() => dirty ? message : '', [dirty, message]));
}

// React Router supports one blocker per router. A library pane and a creation
// dialog can both have a draft, so the library layout owns their shared blocker.
export function useLibraryGuards() {
    const [drafts] = useState(() => new Map());
    useNavigationGuard(useCallback(() => Array.from(drafts.values()).join('\n'), [drafts]));
    return drafts;
}

export function useLibraryDraft(dirty, message) {
    const drafts = useOutletContext();
    const [key] = useState(() => Symbol());
    useReloadGuard(dirty);
    useLayoutEffect(() => {
        if (!dirty) return;
        drafts.set(key, message);
        return () => { drafts.delete(key); };
    }, [drafts, dirty, key, message]);

    // navigate() checks synchronously, before React commits a saved baseline.
    // Exempt only this draft. A second editor may still need confirmation.
    return (close) => {
        drafts.delete(key);
        try {
            close();
        } finally {
            if (dirty) drafts.set(key, message);
        }
    };
}
