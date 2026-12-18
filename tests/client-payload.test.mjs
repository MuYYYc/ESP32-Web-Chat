import assert from 'node:assert/strict';
import test from 'node:test';
import { client, connect, message, presence } from './client-helpers.mjs';

const peer = 'b'.repeat(36);
const historyRequest = {
    type: 'historyRequest', from: peer, requestId: 'hist-' + 'x'.repeat(36), restore_before_id: 10
};
const group = {
    groupId: 'group-' + 'a'.repeat(36), groupName: 'A long group conversation name',
    to: { all: false, users: [peer, ...Array.from({ length: 8 }, (_, i) => String(i).repeat(36))] }
};

test('oversized history envelopes are skipped without blocking later responses', () => {
    const large = message(1, { ...group, data: '汉'.repeat(85) });
    assert.ok(Buffer.byteLength(JSON.stringify(large)) < 1024);
    const app = client({ 'esp-chat-messages': JSON.stringify([large, message(2)]) });
    const socket = connect(app);
    socket.receive(presence);
    socket.receive(historyRequest);
    assert.deepEqual(socket.sent.slice(1).map((entry) => entry.message.id), [2]);
    assert.equal(app.evaluate('wsJoined'), true);
    socket.receive({ type: 'historyInfo', restore_before_id: 10, max_ws_payload_bytes: 2048 });
    socket.receive(historyRequest);
    assert.deepEqual(socket.sent.slice(-2).map((entry) => entry.message.id), [1, 2]);
    assert.ok(Buffer.byteLength(JSON.stringify(socket.sent.at(-2))) > 1024);
});

test('full encoded frame size, not text length, determines whether a draft can be sent', () => {
    const app = client();
    const socket = connect(app);
    socket.receive({ type: 'historyInfo', restore_before_id: 1, max_ws_payload_bytes: 256 });
    socket.receive(presence);
    app.evaluate(`input.value = '"'.repeat(100); sendMessage({ preventDefault() {} })`);
    assert.equal(socket.sent.length, 1);
    assert.equal(app.evaluate('input.value.length'), 100);
    assert.equal(app.evaluate('outbox.length'), 0);
});

test('an oversized queued item stays pending while later items can be sent', () => {
    const app = client();
    const socket = connect(app);
    app.evaluate(`input.value = 'x'.repeat(220); sendMessage({ preventDefault() {} });
        input.value = 'ok'; sendMessage({ preventDefault() {} })`);
    socket.receive({ type: 'historyInfo', restore_before_id: 1, max_ws_payload_bytes: 256 });
    socket.receive(presence);
    assert.deepEqual(socket.sent.slice(1).map((msg) => msg.data), ['ok']);
    assert.equal(JSON.parse(app.storage.get('esp-chat-outbox'))[0].data.length, 220);
    socket.close();
    app.tick(1000);
    const next = app.sockets[1];
    next.open();
    next.receive(presence);
    assert.equal(next.sent[1].data.length, 220);
});

test('longer server text survives replay before metadata, reload and a smaller send limit', () => {
    const app = client();
    const socket = connect(app);
    socket.receive(message(8, { data: 'x'.repeat(512) }));
    socket.receive({ type: 'historyInfo', restore_before_id: 1, max_text_bytes: 64 });
    socket.receive(presence);
    app.evaluate("input.value = 'x'.repeat(65); sendMessage({ preventDefault() {} })");
    assert.equal(socket.sent.length, 1);
    assert.equal(app.evaluate('input.value.length'), 65);
    const reload = client(Object.fromEntries(app.storage));
    assert.equal(reload.evaluate('allMessages[0].data.length'), 512);
    assert.equal(reload.evaluate('lastSeenId'), 8);
});

test('a mid-flush failure keeps oversized and unsent items in original order', () => {
    const app = client();
    const socket = connect(app);
    app.evaluate(`for (const text of ['x'.repeat(220), 'sent', 'failed', 'later']) {
        input.value = text;
        sendMessage({ preventDefault() {} });
    }`);
    const send = socket.send.bind(socket);
    socket.send = (encoded) => {
        send(encoded);
        socket.failSend = true;
    };
    socket.receive({ type: 'historyInfo', restore_before_id: 1, max_ws_payload_bytes: 256 });
    socket.receive(presence);
    assert.equal(socket.sent[1].data, 'sent');
    const pending = JSON.parse(app.storage.get('esp-chat-outbox'));
    assert.deepEqual(pending.map((item) => item.data), ['x'.repeat(220), 'failed', 'later']);
});
