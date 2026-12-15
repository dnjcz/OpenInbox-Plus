import { describe, expect, it } from 'vitest';
import { EdgeImapClient } from '../../src/worker/services/external-imap-pop';

function makeMockSocket(serverLines: string[]) {
  const sent: string[] = [];
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let idx = 0;

  const readable = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (idx < serverLines.length) {
        controller.enqueue(encoder.encode(serverLines[idx++] + '\r\n'));
      } else {
        controller.close();
      }
    },
  });

  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      sent.push(decoder.decode(chunk).trimEnd());
    },
  });

  return {
    sent,
    socket: {
      readable,
      writable,
      closed: Promise.resolve(),
      close: async () => undefined,
      startTls() {
        return this;
      },
    } as unknown as Socket,
  };
}

describe('EdgeImapClient', () => {
  it('sends 163-compatible ID command after LOGIN and parses UID SEARCH', async () => {
    const mock = makeMockSocket([
      '* OK IMAP4rev1 Ready',
      'A1 OK LOGIN completed',
      'A2 OK ID completed',
      '* 2 EXISTS',
      '* OK [UIDVALIDITY 42]',
      'A3 OK [READ-WRITE] SELECT completed',
      '* SEARCH 10 11',
      'A4 OK SEARCH completed',
      'A5 OK LOGOUT completed',
    ]);

    const client = await EdgeImapClient.connect('imap.163.com', 993, 'tls', () => mock.socket);
    await client.login('user@163.com', 'secret');
    const sel = await client.select('INBOX');
    const uids = await client.searchUids('ALL');
    await client.close();

    expect(mock.sent[0]).toBe('A1 LOGIN "user@163.com" "secret"');
    expect(mock.sent[1]).toContain('A2 ID ("name" "OpenInbox"');
    expect(sel.uidValidity).toBe(42);
    expect(uids).toEqual([10, 11]);
  });
});
