// Card 609 — the Ask Abundo chat provider: send → background job → checked every second → answer.
// The real API runs against the fake server, auth is mocked; fake timers drive the checking loop.
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import React from 'react';
import { act, render } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ChatJob } from '../api';
import { installFakeServer } from './support/fakeServer';
import { flush } from './support/queryClient';

jest.mock('../auth', () => require('./support/authMock').authMockModule());
import { setAuthStatus, resetAuth } from './support/authMock';

import {
  CHAT_CONSENT_KEY, CHAT_ERROR_TEXT, CHAT_THREAD_KEY, CHAT_MAX_NET_ERRORS, CHAT_MAX_WAIT_MS, CHAT_MESSAGE_MAX_LEN, CHAT_POLL_DELAY_MS,
  ChatProvider, chatHistory, useChat,
} from '../chat/ChatContext';
import type { ChatContextValue, ChatMessage } from '../chat/ChatContext';

const server = installFakeServer();

// The first POST /ai/chat of each test starts job chat-1; the server then answers its checks
// "running" until told otherwise.
const JOB = '/ai/chat/jobs/chat-1';
const chatPosts = () => server.sent('POST', '/ai/chat');
const jobChecks = () => server.sent('GET', JOB);
const nextCheck = (job: Omit<ChatJob, 'jobId'>) => server.once('GET', JOB, { body: { jobId: 'chat-1', ...job } });

const REPLY = { text: 'You spent **$31.11** per cycle.', source: '3 completed pay cycles · 30 Jul – 9 Sep' };

let chat: ChatContextValue;
function Probe() {
  chat = useChat();
  return null;
}

async function tick(ms = CHAT_POLL_DELAY_MS) {
  await act(async () => { jest.advanceTimersByTime(ms); });
  await flush();
}

async function mount() {
  const view = await render(<ChatProvider><Probe /></ChatProvider>);
  await flush();
  return view;
}

beforeEach(async () => {
  jest.useFakeTimers();
  resetAuth();
  await AsyncStorage.clear();
});

afterEach(() => { jest.useRealTimers(); });

describe('sending a question', () => {
  it('shows the typing state and status line, then the answer', async () => {
    nextCheck({ status: 'running', toolStatus: 'Looking at Eating Out, last 3 cycles…' });
    nextCheck({ status: 'succeeded', reply: REPLY });
    await mount();

    await act(() => chat.send('  Average eating out?  '));
    await flush();
    expect(chatPosts().map((request) => request.body)).toEqual([{ messages: [{ role: 'user', text: 'Average eating out?' }] }]);
    expect(chat.inFlight).toBe(true);

    await tick();
    expect(chat.toolStatus).toBe('Looking at Eating Out, last 3 cycles…');

    await tick();
    expect(chat.inFlight).toBe(false);
    expect(chat.toolStatus).toBeNull();
    const last = chat.messages[chat.messages.length - 1];
    expect(last).toMatchObject({ role: 'assistant', status: 'done', text: REPLY.text, reply: REPLY });
  });

  it('ignores a blank message and a second send while one is in flight', async () => {
    await mount();
    await act(() => chat.send('   '));
    expect(chatPosts()).toHaveLength(0);

    await act(() => chat.send('first'));
    await flush();
    await act(() => chat.send('second'));
    await flush();
    expect(chatPosts()).toHaveLength(1);
  });
});

describe('stop', () => {
  it('stops checking and throws the answer away', async () => {
    nextCheck({ status: 'succeeded', reply: REPLY });
    await mount();
    await act(() => chat.send('Average eating out?'));
    await flush();

    await act(() => chat.stop());
    await tick();
    await tick();

    expect(jobChecks()).toHaveLength(0);
    expect(chat.inFlight).toBe(false);
    expect(chat.messages.map((message) => message.role)).toEqual(['user']);
  });
});

describe('errors and retry', () => {
  it('a failed start shows the error bubble; Retry resends without duplicating the question', async () => {
    server.once('POST', '/ai/chat', 'dropped');
    nextCheck({ status: 'succeeded', reply: REPLY });
    await mount();

    await act(() => chat.send('Average eating out?'));
    await flush();
    expect(chat.messages[1]).toMatchObject({ role: 'assistant', status: 'error', text: CHAT_ERROR_TEXT });

    await act(() => chat.retry());
    await flush();
    expect(chatPosts().map((request) => request.body)).toEqual([
      { messages: [{ role: 'user', text: 'Average eating out?' }] },
      { messages: [{ role: 'user', text: 'Average eating out?' }] },
    ]);
    await tick();
    expect(chat.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(chat.messages[1]).toMatchObject({ status: 'done', text: REPLY.text });
  });

  it('a job the server marks failed shows the error bubble', async () => {
    nextCheck({ status: 'failed', error: 'assistant unavailable' });
    await mount();
    await act(() => chat.send('Hi'));
    await flush();
    await tick();
    expect(chat.messages[1]).toMatchObject({ status: 'error' });
    expect(chat.inFlight).toBe(false);
  });

  it('a gone job (404) fails straight away', async () => {
    server.fail(JOB, 404);
    await mount();
    await act(() => chat.send('Hi'));
    await flush();
    await tick();
    await tick();
    await tick();
    expect(chat.messages[1]).toMatchObject({ status: 'error' });
    expect(jobChecks()).toHaveLength(1);
    expect(chat.inFlight).toBe(false);
  });

  it('[A22b] a server error (5xx) on a check is retried like a dropped call, not a hard fail', async () => {
    server.once('GET', JOB, { status: 503 });
    nextCheck({ status: 'succeeded', reply: REPLY });
    await mount();
    await act(() => chat.send('Hi'));
    await flush();
    await tick();
    expect(chat.messages).toHaveLength(1);
    expect(chat.inFlight).toBe(true);
    await tick();
    expect(chat.messages[1]).toMatchObject({ status: 'done', text: REPLY.text });
  });

  it('[A22c] a good check resets the dropped-call count', async () => {
    const drops = CHAT_MAX_NET_ERRORS - 1;
    for (let i = 0; i < drops; i += 1) server.once('GET', JOB, 'dropped');
    nextCheck({ status: 'running' });
    for (let i = 0; i < drops; i += 1) server.once('GET', JOB, 'dropped');
    nextCheck({ status: 'succeeded', reply: REPLY });
    await mount();
    await act(() => chat.send('Hi'));
    await flush();
    for (let i = 0; i < drops * 2 + 2; i += 1) await tick();
    expect(chat.messages[1]).toMatchObject({ status: 'done' });
  });

  it('tolerates a few dropped network calls, then answers', async () => {
    for (let i = 0; i < CHAT_MAX_NET_ERRORS - 1; i += 1) server.once('GET', JOB, 'dropped');
    nextCheck({ status: 'succeeded', reply: REPLY });
    await mount();
    await act(() => chat.send('Hi'));
    await flush();
    for (let i = 0; i < CHAT_MAX_NET_ERRORS; i += 1) await tick();
    expect(chat.messages[1]).toMatchObject({ status: 'done' });
  });

  it('gives up after too many dropped calls in a row', async () => {
    for (let i = 0; i < CHAT_MAX_NET_ERRORS; i += 1) server.once('GET', JOB, 'dropped');
    await mount();
    await act(() => chat.send('Hi'));
    await flush();
    for (let i = 0; i < CHAT_MAX_NET_ERRORS; i += 1) await tick();
    expect(chat.messages[1]).toMatchObject({ status: 'error' });
    expect(chat.inFlight).toBe(false);
  });

  it('gives up when the answer takes too long overall', async () => {
    await mount();
    await act(() => chat.send('Hi'));
    await flush();
    const checks = Math.ceil(CHAT_MAX_WAIT_MS / CHAT_POLL_DELAY_MS) + 2;
    for (let i = 0; i < checks; i += 1) await tick();
    expect(chat.messages[1]).toMatchObject({ status: 'error' });
  });
});

describe('opening, new chat and sign-out', () => {
  it('a follow-up into a thread started from the Ask pill keeps it as is and focuses the keyboard', async () => {
    nextCheck({ status: 'succeeded', reply: REPLY });
    await mount();
    await act(() => chat.send('Hi'));
    await flush();
    await tick();
    const thread = [{ role: 'user', text: 'Hi' }, { role: 'assistant', status: 'done', text: REPLY.text }];

    await act(() => chat.openChat({ seed: 'You are on track this cycle.' }));
    expect(chat.open).toBe(true);
    expect(chat.autoFocus).toBe(true);
    expect(chat.messages).toHaveLength(2);
    expect(chat.messages).toMatchObject(thread);

    await act(() => chat.closeChat());
    await act(() => chat.openChat());
    expect(chat.autoFocus).toBe(false);
    expect(chat.messages).toMatchObject(thread);
  });

  it('a saved question that never got its answer reloads with the error bubble, and Retry asks once', async () => {
    const first = await mount();
    await act(() => chat.send('Why?'));
    await flush();
    await first.unmount(); // the app closes mid-answer

    await mount();
    expect(chat.messages).toMatchObject([
      { role: 'user', text: 'Why?' },
      { role: 'assistant', status: 'error', text: CHAT_ERROR_TEXT },
    ]);
    await act(() => chat.retry());
    await flush();
    expect(chatPosts().map((request) => request.body)).toEqual([
      { messages: [{ role: 'user', text: 'Why?' }] },
      { messages: [{ role: 'user', text: 'Why?' }] },
    ]);
  });

  it('a chat started while the saved thread is still loading is kept and saved', async () => {
    await AsyncStorage.setItem(CHAT_THREAD_KEY, JSON.stringify([{ id: 'x', role: 'user', text: 'older' }]));
    const read = AsyncStorage.getItem.bind(AsyncStorage);
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const getItem = jest.spyOn(AsyncStorage, 'getItem').mockImplementation(async (key) => { await held; return read(key); });
    const first = await mount();
    await act(() => chat.send('Hi'));
    await act(async () => { release(); });
    await flush();
    getItem.mockRestore();
    expect(chat.messages).toMatchObject([{ role: 'user', text: 'Hi' }]);

    await first.unmount();
    await mount();
    expect(chat.messages[0]).toMatchObject({ role: 'user', text: 'Hi' });
  });

  it('the conversation survives a follow-up, closing and relaunching, until New chat clears it', async () => {
    nextCheck({ status: 'succeeded', reply: REPLY });
    const first = await mount();
    await act(() => chat.openChat({ seed: 'You are on track this cycle.' }));
    await act(() => chat.send('Why?'));
    await flush();
    await tick();
    const thread = [
      { role: 'assistant', status: 'done', text: 'You are on track this cycle.' },
      { role: 'user', text: 'Why?' },
      { role: 'assistant', status: 'done', text: REPLY.text },
    ];

    await act(() => chat.closeChat());
    await act(() => chat.openChat({ seed: 'A newer analysis.' }));
    expect(chat.messages).toMatchObject(thread);

    await first.unmount();
    const second = await mount();
    expect(chat.messages).toMatchObject(thread);

    await act(() => chat.newChat());
    await flush();
    await second.unmount();
    await mount();
    expect(chat.messages).toEqual([]);
  });

  it('a follow-up summary longer than the server allows is cut to fit', async () => {
    // The server rejects any message over CHAT_MESSAGE_MAX_LEN, so an uncut seed would make every
    // question in the thread fail — and Retry with it.
    await mount();
    await act(() => chat.openChat({ seed: 'x'.repeat(CHAT_MESSAGE_MAX_LEN + 500) }));
    expect(chat.messages[0].text).toHaveLength(CHAT_MESSAGE_MAX_LEN);
  });

  it('New chat clears the thread', async () => {
    await mount();
    await act(() => chat.send('Hi'));
    await flush();
    await act(() => chat.newChat());
    expect(chat.messages).toEqual([]);
    expect(chat.inFlight).toBe(false);
  });

  it('signing out clears the conversation, on the device too, and closes the sheet', async () => {
    await mount();
    await act(() => chat.openChat());
    await act(() => chat.send('Hi'));
    await flush();

    await act(() => setAuthStatus('anon'));
    await flush();
    expect(chat.messages).toEqual([]);
    expect(chat.open).toBe(false);
    expect(chat.inFlight).toBe(false);
    expect(await AsyncStorage.getItem(CHAT_THREAD_KEY)).toBeNull();
  });

  it('[A22f] signing out while the start request is pending never starts checking', async () => {
    const start = server.hold('/ai/chat');
    await mount();
    await act(() => chat.send('Hi'));
    await flush();

    await act(() => setAuthStatus('anon'));
    await act(async () => { start.release(); });
    await tick();
    await tick();

    expect(jobChecks()).toHaveLength(0);
    expect(chat.messages).toEqual([]);
  });

  it('[A22a] a follow-up opened mid-answer keeps the thread, and the answer still lands', async () => {
    const poll = server.hold(JOB);
    await mount();
    await act(() => chat.send('old question'));
    await flush();
    await tick(); // the poll is now in flight

    await act(() => chat.openChat({ seed: 'You are on track this cycle.' }));
    nextCheck({ status: 'succeeded', reply: REPLY });
    await act(async () => { poll.release(); });
    await flush();

    expect(chat.messages).toEqual([
      expect.objectContaining({ role: 'user', text: 'old question' }),
      expect.objectContaining({ role: 'assistant', status: 'done', text: REPLY.text }),
    ]);
    expect(chat.inFlight).toBe(false);
  });

  it('[A22h] the first question after a seed sends the summary as the opening answer', async () => {
    await mount();
    await act(() => chat.openChat({ seed: 'You are on track this cycle.' }));
    await act(() => chat.send('Why?'));
    await flush();
    expect(chatPosts().map((request) => request.body)).toEqual([{ messages: [
      { role: 'assistant', text: 'You are on track this cycle.' },
      { role: 'user', text: 'Why?' },
    ] }]);
  });

  it('[A22e] Retry after a failed follow-up resends the seed and the question once each', async () => {
    server.once('POST', '/ai/chat', 'dropped');
    await mount();
    await act(() => chat.openChat({ seed: 'Summary.' }));
    await act(() => chat.send('Why?'));
    await flush();
    expect(chat.messages[2]).toMatchObject({ status: 'error' });

    await act(() => chat.retry());
    await flush();
    const resent = { messages: [
      { role: 'assistant', text: 'Summary.' },
      { role: 'user', text: 'Why?' },
    ] };
    expect(chatPosts().map((request) => request.body)).toEqual([resent, resent]);
    expect(chat.messages.map((message) => message.role)).toEqual(['assistant', 'user']);
  });
});

describe('the saved thread', () => {
  const saveThread = () => AsyncStorage.setItem(CHAT_THREAD_KEY, JSON.stringify([
    { id: 'm0', role: 'user', text: 'Hi' },
    { id: 'm1', role: 'assistant', status: 'done', text: REPLY.text },
  ]));

  it('[A1] launching signed out drops the saved thread, on the device too', async () => {
    await saveThread();
    setAuthStatus('anon');
    await mount();
    expect(chat.messages).toEqual([]);
    expect(await AsyncStorage.getItem(CHAT_THREAD_KEY)).toBeNull();
  });

  it('[A2] an unreadable saved thread opens an empty chat, never a blank sheet', async () => {
    const cases: [string, () => Promise<unknown>][] = [
      ['not JSON', () => AsyncStorage.setItem(CHAT_THREAD_KEY, '{oops')],
      ['a failed read', async () => {
        const read = AsyncStorage.getItem.bind(AsyncStorage);
        jest.spyOn(AsyncStorage, 'getItem').mockImplementation(async (key) => {
          if (key === CHAT_THREAD_KEY) throw new Error('disk');
          return read(key);
        });
      }],
    ];
    for (const [label, arrange] of cases) {
      await AsyncStorage.clear();
      await arrange();
      const view = await mount();
      expect({ label, messages: chat.messages, loaded: chat.consentLoaded }).toEqual({ label, messages: [], loaded: true });
      await view.unmount();
      jest.restoreAllMocks();
    }
  });

  it('[A3] a question asked after a relaunch never shares an id with the reloaded messages', async () => {
    await saveThread();
    await mount();
    await act(() => chat.send('And now?'));
    await flush();
    const ids = chat.messages.map((message) => message.id);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
  });
});

describe('consent', () => {
  it('is saved with a timestamp and read back on the next launch', async () => {
    const first = await mount();
    expect(chat.consentLoaded).toBe(true);
    expect(chat.consentedAt).toBeNull();

    await act(() => chat.acceptConsent());
    await flush();
    expect(chat.consentedAt).not.toBeNull();
    expect(await AsyncStorage.getItem(CHAT_CONSENT_KEY)).toBe(chat.consentedAt);

    await first.unmount();
    await mount();
    expect(chat.consentedAt).toBe(await AsyncStorage.getItem(CHAT_CONSENT_KEY));
  });
});

describe('chatHistory', () => {
  it('keeps questions and finished answers (with their source), drops errors, keeps the last 20', () => {
    const messages: ChatMessage[] = [
      { id: '1', role: 'user', text: 'q1' },
      { id: '2', role: 'assistant', status: 'done', text: 'a1', reply: { text: 'a1', source: 'last 3 cycles' } },
      { id: '3', role: 'user', text: 'q2' },
      { id: '4', role: 'assistant', status: 'error', text: CHAT_ERROR_TEXT },
      { id: '5', role: 'user', text: 'q3' },
    ];
    expect(chatHistory(messages)).toEqual([
      { role: 'user', text: 'q1' },
      { role: 'assistant', text: 'a1 (Source: last 3 cycles)' },
      { role: 'user', text: 'q2' },
      { role: 'user', text: 'q3' },
    ]);

    const long: ChatMessage[] = Array.from({ length: 25 }, (_, i) => ({ id: `${i}`, role: 'user' as const, text: `q${i}` }));
    const trimmed = chatHistory(long);
    expect(trimmed).toHaveLength(20);
    expect(trimmed[19]).toEqual({ role: 'user', text: 'q24' });
  });

  it('a trimmed history starts on a question, never an old answer', () => {
    // 11 questions + 10 answers: the last 20 would start with answer a0, which the server reads
    // as the insights summary seed. The trim drops it so the history starts on q1.
    const turns: ChatMessage[] = [];
    for (let i = 0; i < 11; i++) {
      turns.push({ id: `q${i}`, role: 'user', text: `q${i}` });
      if (i < 10) turns.push({ id: `a${i}`, role: 'assistant', status: 'done', text: `a${i}` });
    }
    const trimmed = chatHistory(turns);
    expect(trimmed).toHaveLength(19);
    expect(trimmed[0]).toEqual({ role: 'user', text: 'q1' });
    expect(trimmed[18]).toEqual({ role: 'user', text: 'q10' });
  });

  it('a short seeded history keeps the seed first', () => {
    const seeded: ChatMessage[] = [
      { id: 's', role: 'assistant', status: 'done', text: 'summary' },
      { id: 'q', role: 'user', text: 'why?' },
    ];
    expect(chatHistory(seeded)[0]).toEqual({ role: 'assistant', text: 'summary' });
  });

  it('a long seeded history pins the analysis first, then starts on a question', () => {
    const seed: ChatMessage = { id: 's', role: 'assistant', status: 'done', text: 'analysis' };
    const pairs = (count: number): ChatMessage[] => Array.from({ length: count }, (_, i) => [
      { id: `q${i}`, role: 'user' as const, text: `q${i}` },
      { id: `a${i}`, role: 'assistant' as const, status: 'done' as const, text: `a${i}` },
    ]).flat();
    const latest: ChatMessage = { id: 'l', role: 'user', text: 'latest' };
    const again: ChatMessage = { id: 'g', role: 'user', text: 'again?' };
    // The second case asks twice in a row (an error bubble between them is dropped), so the latest
    // 19 turns would start on answer a1.
    const cases: [ChatMessage[], number, string][] = [
      [[seed, ...pairs(15), latest], 20, 'q6'],
      [[seed, ...pairs(10), again, latest], 19, 'q2'],
    ];
    for (const [messages, length, firstQuestion] of cases) {
      const trimmed = chatHistory(messages);
      expect(trimmed).toHaveLength(length);
      expect(trimmed[0]).toEqual({ role: 'assistant', text: 'analysis' });
      expect(trimmed[1]).toEqual({ role: 'user', text: firstQuestion });
      expect(trimmed[length - 1]).toEqual({ role: 'user', text: 'latest' });
    }
  });
});

// ===== QA (card 609) — races and odd server states the happy path doesn't reach =====

describe('QA edges', () => {
  // [A15] New chat while the POST is still in the air: when it lands, the old job must not start
  // polling or drop its answer into the fresh thread.
  it('a start that resolves after New chat never polls or answers', async () => {
    const start = server.hold('/ai/chat');
    nextCheck({ status: 'succeeded', reply: REPLY });
    await mount();
    await act(() => chat.send('Average eating out?'));
    await flush();

    await act(() => chat.newChat());
    await act(async () => { start.release(); });
    await tick();
    await tick();

    expect(jobChecks()).toHaveLength(0);
    expect(chat.messages).toEqual([]);
    expect(chat.inFlight).toBe(false);
  });

  // [A16] A "succeeded" job with no reply is a broken answer, not a blank bubble — and the loop
  // stops instead of polling on.
  it('a succeeded job with no reply shows the error bubble straight away and stops checking', async () => {
    nextCheck({ status: 'succeeded', reply: null });
    await mount();
    await act(() => chat.send('Hi'));
    await flush();
    await tick();

    expect(chat.messages[1]).toMatchObject({ role: 'assistant', status: 'error', text: CHAT_ERROR_TEXT });
    expect(chat.inFlight).toBe(false);
    await tick();
    expect(jobChecks()).toHaveLength(1);
  });

  // [A17] Retry only replaces an error bubble. After a good answer it must do nothing — otherwise
  // it would chop off the answer and resend (a second paid run).
  it('Retry after a good answer does nothing', async () => {
    nextCheck({ status: 'succeeded', reply: REPLY });
    await mount();
    await act(() => chat.send('Hi'));
    await flush();
    await tick();
    expect(chat.messages.map((message) => message.role)).toEqual(['user', 'assistant']);

    await act(() => chat.retry());
    await flush();
    expect(chatPosts()).toHaveLength(1);
    expect(chat.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
  });
});
