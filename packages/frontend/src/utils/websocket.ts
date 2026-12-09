import { io, Socket } from 'socket.io-client';
import { ref, watch } from 'vue';
import { API_BASE_URL } from '@/utils/api-base-url.ts';
import { authToken, clearAuthToken } from '@/utils/auth.ts';

const WS_BASE_URL = (
    import.meta.env.VITE_WS_URL || (API_BASE_URL.startsWith('http') ? API_BASE_URL : '')
).trim();
const URL = WS_BASE_URL || undefined;
const path = WS_BASE_URL ? '/websocket' : '/api/websocket';
let activeAuthToken = authToken.value;
let socket: Socket | null = null;

function getAuthPayload() {
    return authToken.value ? { token: authToken.value } : {};
}

function provideAuth(callback: (data: object) => void) {
    callback(getAuthPayload());
}

const joinedRooms = new Map<string, number>();

export const socketConnected = ref(false);
export const socketReconnecting = ref(false);
export const socketReconnectAttempt = ref(0);
export const socketLastError = ref('');

function ensureSocket(): Socket {
    if (socket) return socket;

    activeAuthToken = authToken.value;
    const instance = io(URL, {
        path,
        auth: provideAuth,
        transports: ['websocket', 'polling'],
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 10000,
        randomizationFactor: 0.5,
        timeout: 20000
    });

    instance.on('connect', () => {
        socketConnected.value = true;
        socketReconnecting.value = false;
        socketReconnectAttempt.value = 0;
        socketLastError.value = '';
        for (const room of joinedRooms.keys()) {
            instance.emit('join', room);
        }
    });

    instance.on('disconnect', () => {
        socketConnected.value = false;
    });

    instance.io.on('reconnect_attempt', attempt => {
        socketReconnecting.value = true;
        socketReconnectAttempt.value = attempt;
    });

    instance.io.on('reconnect_error', error => {
        socketLastError.value = error.message;
    });

    instance.io.on('reconnect_failed', () => {
        socketReconnecting.value = false;
        socketLastError.value = 'WebSocket reconnect failed';
    });

    instance.on('connect_error', error => {
        socketLastError.value = error.message;
        if (error.message === 'Unauthorized' && authToken.value) {
            instance.disconnect();
            clearAuthToken();
            activeAuthToken = authToken.value;
            instance.auth = provideAuth;
            instance.connect();
        }
    });

    socket = instance;
    return instance;
}

const refreshSocketAuth = () => {
    const nextAuthToken = authToken.value;
    if (!socket) {
        activeAuthToken = nextAuthToken;
        return;
    }
    socket.auth = provideAuth;
    if (nextAuthToken === activeAuthToken) return;

    activeAuthToken = nextAuthToken;
    if (socket.connected || socket.active) {
        socket.disconnect();
    }
    socket.connect();
};

// Socket identity is fixed at handshake, so login, logout and token replacement must reconnect.
watch(authToken, refreshSocketAuth);

export const joinRoom = (room: string, forceReplay = false) => {
    const instance = ensureSocket();
    const currentCount = joinedRooms.get(room) || 0;
    joinedRooms.set(room, currentCount + 1);
    if ((currentCount === 0 || forceReplay) && instance.connected) instance.emit('join', room);
};

export const leaveRoom = (room: string) => {
    const currentCount = joinedRooms.get(room) || 0;
    if (currentCount <= 1) {
        joinedRooms.delete(room);
        if (socket?.connected) socket.emit('leave', room);
        return;
    }

    joinedRooms.set(room, currentCount - 1);
};

export default {
    getInstance() {
        return ensureSocket();
    },
    leaveRoom,
    joinRoom
};
