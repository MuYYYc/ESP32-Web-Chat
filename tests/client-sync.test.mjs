import assert from 'node:assert/strict';
import test from 'node:test';
import { client, message, connect, presence } from './client-helpers.mjs';

test('missing or malformed snapshots invalidate an otherwise valid replay cursor', () => {
    for (const cached of [undefined, '{broken', 'null', '{}', '[false]']) {
        const app = client({ 'esp-chat-messages': cached, 'esp-chat-last-seen-id': '90' });
        assert.equal(connect(app).sent[0].since_id, 0);
    }
    const empty = client({ 'esp-chat-messages': '[]', 'esp-chat-last-seen-id': '90' });
    assert.equal(connect(empty).sent[0].since_id, 90);
});

test('a partial cache repair survives reload and keeps valid later messages without duplicates', () => {
    const app = client({
        'esp-chat-messages': JSON.stringify([message(1), message(2, { data: null }), message(3)]),
        'esp-chat-last-seen-id': '3'
    });
    const first = connect(app);
    assert.equal(first.sent[0].since_id, 0);
    assert.equal(app.evaluate('allMessages.length'), 2);
    first.receive(message(1));
    const reloaded = client(Object.fromEntries(app.storage));
    const next = connect(reloaded);
    assert.equal(next.sent[0].since_id, 1);
    next.receive(message(2));
    next.receive(message(3));
    next.receive(presence);
    assert.equal(reloaded.evaluate("allMessages.map(msg => msg.id).join(',')"), '1,2,3');
    assert.equal(reloaded.evaluate('lastSeenId'), 3);
});

test('a cursor reset before replay survives reload even with higher IDs in the cache', () => {
    const app = client({ 'esp-chat-messages': JSON.stringify([message(8)]) });
    const socket = connect(app);
    assert.equal(socket.sent[0].since_id, 8);
    socket.receive({ type: 'error', code: 'bad_since_id' });
    const reloaded = client(Object.fromEntries(app.storage));
    assert.equal(connect(reloaded).sent[0].since_id, 0);
});

test('failed cursor reset cannot disguise a partial snapshot as a complete one', () => {
    const damaged = JSON.stringify([null, message(7)]);
    const app = client({
        'esp-chat-messages': damaged, 'esp-chat-last-seen-id': '7'
    }, { failKey: 'esp-chat-last-seen-id' });
    const socket = connect(app);
    socket.receive(message(2));
    assert.equal(app.storage.get('esp-chat-messages'), damaged);
    app.options.failKey = null;
    socket.receive(message(3));
    assert.equal(app.storage.get('esp-chat-last-seen-id'), '3');
    assert.deepEqual(JSON.parse(app.storage.get('esp-chat-messages')).map((msg) => msg.id), [2, 3, 7]);
});

test('control messages and invalid chat cannot poison the replay cursor', () => {
    const app = client();
    const socket = connect(app);
    socket.receive({ ...presence, id: 999999 });
    socket.receive(message(999999, { data: {} }));
    for (const id of [true, [123], '123', 0.5]) {
        socket.receive(message(id));
    }
    socket.receive(message(999999, { timestamp: null }));
    assert.equal(app.evaluate('lastSeenId'), 0);
    socket.receive(message(4));
    socket.receive(message(4));
    assert.equal(app.evaluate('lastSeenId'), 4);
    assert.equal(app.evaluate('allMessages.length'), 1);
    socket.receive(message(5, { to: { all: false, users: ['carol'] } }));
    assert.equal(app.evaluate('lastSeenId'), 5);
    assert.equal(app.evaluate('allMessages.length'), 1);
});

test('failed message persistence cannot advance the durable replay cursor', () => {
    const app = client();
    const socket = connect(app);
    socket.receive(presence);
    app.options.failKey = 'esp-chat-messages';
    socket.receive(message(8));
    socket.receive(message(9, { to: { all: false, users: ['carol'] } }));
    assert.equal(app.storage.get('esp-chat-last-seen-id'), '0');
    app.options.failKey = null;
    socket.receive(message(8));
    assert.equal(app.evaluate('allMessages.length'), 1);
    const reloaded = client(Object.fromEntries(app.storage));
    assert.equal(reloaded.evaluate('allMessages.length'), 1);
    assert.equal(reloaded.evaluate('lastSeenId'), 8);
});
