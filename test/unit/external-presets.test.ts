import { describe, expect, it } from 'vitest';
import { detectMailPreset } from '../../src/shared/external-presets';

describe('detectMailPreset', () => {
  it('recognizes QQ, 163, Gmail, and Outlook presets', () => {
    const qq = detectMailPreset('user@qq.com');
    expect(qq?.imap.host).toBe('imap.qq.com');
    expect(qq?.smtp.port).toBe(465);
    expect(qq?.preferredChannel).toBe('flys2');

    const netease = detectMailPreset('foo@163.com');
    expect(netease?.imap.host).toBe('imap.163.com');
    expect(netease?.preferredChannel).toBe('flys2');

    const gmail = detectMailPreset('bar@gmail.com');
    expect(gmail?.imap.host).toBe('imap.gmail.com');
    expect(gmail?.preferredChannel).toBe('worker');

    const outlook = detectMailPreset('baz@outlook.com');
    expect(outlook?.imap.host).toBe('outlook.office365.com');
    expect(outlook?.smtp.port).toBe(587);
    expect(outlook?.smtp.security).toBe('starttls');
  });

  it('returns null for unknown custom domains', () => {
    expect(detectMailPreset('user@custom-company.org')).toBeNull();
  });
});
