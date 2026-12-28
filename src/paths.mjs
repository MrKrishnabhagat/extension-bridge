import os from 'node:os';
import path from 'node:path';

export const HOST_NAME = 'dev.extpilot.host';
export const home = () => process.env.EXTPILOT_HOME || path.join(os.homedir(), '.extpilot');
export const runDir = () => path.join(home(), 'run');
export const socketPath = (pid) => (process.platform === 'win32' ? `\\\\.\\pipe\\extpilot-${pid}` : path.join(runDir(), `${pid}.sock`));

/** Browser data folders, per platform. The helper manifest goes in <dir>/NativeMessagingHosts. */
export function browsers(platform = process.platform, base = os.homedir()) {
  if (platform === 'darwin') {
    const a = path.join(base, 'Library', 'Application Support');
    return { Chrome: path.join(a, 'Google/Chrome'), 'Chrome Beta': path.join(a, 'Google/Chrome Beta'), 'Chrome Canary': path.join(a, 'Google/Chrome Canary'), Chromium: path.join(a, 'Chromium'), Edge: path.join(a, 'Microsoft Edge'), Brave: path.join(a, 'BraveSoftware/Brave-Browser') };
  }
  if (platform === 'win32') return {};
  const c = path.join(base, '.config');
  return { Chrome: path.join(c, 'google-chrome'), 'Chrome Beta': path.join(c, 'google-chrome-beta'), Chromium: path.join(c, 'chromium'), Edge: path.join(c, 'microsoft-edge'), Brave: path.join(c, 'BraveSoftware/Brave-Browser') };
}
export const WINDOWS_KEYS = {
  Chrome: 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts', Edge: 'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts',
  Chromium: 'HKCU\\Software\\Chromium\\NativeMessagingHosts', Brave: 'HKCU\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts',
};
