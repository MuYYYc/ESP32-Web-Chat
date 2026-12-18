import assert from 'node:assert/strict';
import test from 'node:test';
import { client, connect, message, presence } from './client-helpers.mjs';

test('network changes probe a joined socket and queue chat until presence returns', () => {
    const app = client();
    const socket = connect(app);
    socket.receive(presence);
    app.listeners.get('offline')();
    app.listeners.get('online')();
    app.evaluate("input.value = 'hello'; sendMessage({ preventDefault() {} })");
    assert.deepEqual(socket.sent.map((msg) => msg.type), ['join', 'getOnlineUser']);
    assert.equal(app.evaluate('outbox.length'), 1);
    socket.receive({ type: 'onlineUsers', data: [] });
    assert.equal(app.evaluate('outbox.length'), 1);
    socket.receive(presence);
    assert.deepEqual(socket.sent.map((msg) => msg.type), ['join', 'getOnlineUser', 'text']);
    app.tick(20000);
    assert.equal(app.sockets.length, 1);
    assert.equal(app.evaluate('wsJoined'), true);
});

test('an unresponsive open socket is replaced without waiting for the normal heartbeat', () => {
    const app = client({}, { deferClose: true });
    const old = connect(app);
    old.receive(presence);
    old.receive(message(7));
    app.listeners.get('online')();
    app.evaluate("input.value = 'hello'; sendMessage({ preventDefault() {} })");
    app.tick(16000);
    assert.equal(app.sockets.length, 2);
    const next = app.sockets[1];
    next.open();
    old.receive(presence);
    old.finishClose();
    assert.equal(next.sent[0].since_id, 7);
    assert.deepEqual(next.sent.map((msg) => msg.type), ['join']);
    next.receive(presence);
    assert.deepEqual(next.sent.map((msg) => msg.type), ['join', 'text']);
});

test('online during join does not probe and online during closing starts only one retry', () => {
    const app = client({}, { deferClose: true });
    const old = connect(app);
    app.listeners.get('online')();
    assert.deepEqual(old.sent.map((msg) => msg.type), ['join']);
    old.receive(presence);
    old.close();
    app.listeners.get('online')();
    app.listeners.get('online')();
    assert.equal(app.sockets.length, 2);
    old.finishClose();
    app.sockets[1].open();
    app.sockets[1].receive(presence);
    app.tick(16000);
    assert.equal(app.sockets.length, 2);
});
