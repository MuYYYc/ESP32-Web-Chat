import assert from 'node:assert/strict';
import test from 'node:test';
import { client, connect, message, presence } from './client-helpers.mjs';

function countRows(app) {
    app.evaluate(`
        let rows = 0;
        const createRow = createMessageElement;
        createMessageElement = (msg) => { rows++; return createRow(msg); };
    `);
}

test('join replay stores each cursor but only renders the final snapshot', () => {
    const app = client({ 'esp-chat-messages': JSON.stringify([message(1)]) });
    countRows(app);
    const socket = connect(app);
    for (let id = 2; id <= 21; id++) {
        socket.receive(message(id));
        assert.equal(app.storage.get('esp-chat-last-seen-id'), String(id));
    }
    assert.equal(app.evaluate('rows'), 0);
    socket.receive(presence);
    socket.receive(presence);
    assert.equal(app.evaluate('rows'), 21);
    socket.receive(message(22));
    assert.equal(app.evaluate('rows'), 43);
});

test('an interrupted replay renders partial results and resumes at the saved cursor', () => {
    const app = client();
    countRows(app);
    const first = connect(app);
    first.receive(message(5));
    first.receive(message(6));
    first.close();
    assert.equal(app.evaluate('rows'), 2);
    app.tick(1000);
    const next = app.sockets.at(-1);
    next.open();
    assert.equal(next.sent[0].since_id, 6);
    next.receive(presence);
    assert.equal(app.evaluate('rows'), 2);
});

test('replayed group creation does not switch the active conversation', () => {
    const app = client();
    const socket = connect(app);
    const group = {
        type: 'newGroup', groupId: 'group-a', groupName: 'Team',
        to: { all: false, users: ['alice', 'bob'] }
    };
    socket.receive(message(1, group));
    socket.receive(presence);
    assert.equal(app.evaluate('currentConversation.id'), 'global');
    assert.equal(app.evaluate("conversations['group-a'].name"), 'Team');
    socket.receive(message(2, { ...group, groupId: 'group-b' }));
    assert.equal(app.evaluate('currentConversation.id'), 'group-b');
});
