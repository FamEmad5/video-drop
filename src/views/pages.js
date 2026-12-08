import { escapeHtml } from '../utils/http.js';
import { formatBytes, formatTime } from '../utils/format.js';
import { evaluateLink, LINK_STATE } from '../services/links.js';
import { layout } from './layout.js';

const STATE_LABEL = {
  [LINK_STATE.ACTIVE]: 'active',
  [LINK_STATE.REVOKED]: 'revoked',
  [LINK_STATE.EXPIRED]: 'expired',
  [LINK_STATE.EXHAUSTED]: 'used up',
  [LINK_STATE.NOT_FOUND]: 'missing',
};

export function messagePage({ title, message, hint = '' }) {
  return layout({
    title,
    body: `<div class="center">
  <h1 class="big">${escapeHtml(title)}</h1>
  <p class="sub">${escapeHtml(message)}</p>
  ${hint ? `<p class="sub">${escapeHtml(hint)}</p>` : ''}
</div>`,
  });
}

export function loginPage({ error = '' } = {}) {
  return layout({
    title: 'Sign in',
    body: `<div class="center">
  <h1>video-drop</h1>
  <p class="sub">Admin sign in.</p>
  <div class="panel">
    ${error ? `<div class="flash error">${escapeHtml(error)}</div>` : ''}
    <form method="post" action="/admin/login">
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" autofocus required>
      <p></p>
      <button type="submit">Sign in</button>
    </form>
  </div>
</div>`,
  });
}

export function dashboardPage({ videos, links, baseUrl, flash = null }) {
  const options = videos
    .map((video) => `<option value="${escapeHtml(video.id)}">${escapeHtml(video.original_name)} (${formatBytes(video.size_bytes)})</option>`)
    .join('');

  const videoRows = videos.length
    ? videos.map((video) => `<tr>
  <td>
    <div class="name">${escapeHtml(video.original_name)}</div>
    <div class="meta">${formatBytes(video.size_bytes)} &middot; ${escapeHtml(video.mime_type)} &middot; ${video.active_links} active link${video.active_links === 1 ? '' : 's'} &middot; uploaded ${escapeHtml(formatTime(video.created_at))}</div>
    <div class="hash">sha256 ${escapeHtml(video.sha256)}</div>
  </td>
  <td style="width:100px;text-align:right">
    <form class="inline" method="post" action="/admin/videos/${escapeHtml(video.id)}/delete">
      <button class="danger" type="submit">Delete</button>
    </form>
  </td>
</tr>`).join('')
    : '<tr><td colspan="2" class="muted">No files yet.</td></tr>';

  const linkRows = links.length
    ? links.map((link) => {
      const state = evaluateLink(link).state;
      const limit = link.max_downloads === null ? 'unlimited' : `${link.download_count} / ${link.max_downloads}`;
      const expires = link.expires_at ? formatTime(link.expires_at) : 'never';
      return `<tr>
  <td>
    <div class="name">${escapeHtml(link.label || link.original_name)}</div>
    <div class="meta">${escapeHtml(link.original_name)} &middot; ${limit} downloads &middot; expires ${escapeHtml(expires)} &middot; ${link.password_hash ? 'password' : 'no password'}</div>
    <div class="url">${escapeHtml(`${baseUrl}/d/${link.token}`)}</div>
  </td>
  <td style="width:90px"><span class="badge ${escapeHtml(state)}">${escapeHtml(STATE_LABEL[state])}</span></td>
  <td style="width:110px;text-align:right">
    <form class="inline" method="post" action="/admin/links/${escapeHtml(link.id)}/revoke">
      <button class="ghost" type="submit">Revoke</button>
    </form>
  </td>
</tr>`;
    }).join('')
    : '<tr><td colspan="3" class="muted">No links yet. Create one below.</td></tr>';

  return layout({
    title: 'video-drop admin',
    body: `<div class="topbar">
  <div>
    <h1>video-drop</h1>
    <div class="sub">Original files, untouched. ${videos.length} file${videos.length === 1 ? '' : 's'}, ${links.length} link${links.length === 1 ? '' : 's'}.</div>
  </div>
  <form class="inline" method="post" action="/admin/logout"><button class="ghost" type="submit">Sign out</button></form>
</div>
${flash ? `<div class="flash ${flash.kind}">${escapeHtml(flash.message)}</div>` : ''}

<div class="panel">
  <h2>Upload a file</h2>
  <form method="post" action="/admin/videos" enctype="multipart/form-data">
    <label for="file">Video file, stored exactly as uploaded</label>
    <input id="file" name="file" type="file" required>
    <p class="meta">A SHA-256 is computed on arrival so every download can be verified. Nothing is re-encoded.</p>
    <button type="submit">Upload</button>
  </form>
</div>

<div class="panel">
  <h2>Files</h2>
  <table>
    <thead><tr><th>File</th><th></th></tr></thead>
    <tbody>${videoRows}</tbody>
  </table>
</div>

<div class="panel">
  <h2>New link</h2>
  ${videos.length ? `<form method="post" action="/admin/links">
    <div class="grid">
      <div>
        <label for="video_id">File</label>
        <select id="video_id" name="video_id" required>${options}</select>
      </div>
      <div>
        <label for="label">Label (optional)</label>
        <input id="label" name="label" type="text" maxlength="120" placeholder="client review">
      </div>
      <div>
        <label for="max_downloads">Max downloads (optional)</label>
        <input id="max_downloads" name="max_downloads" type="number" min="1" step="1" placeholder="unlimited">
      </div>
      <div>
        <label for="expires_at">Expires (optional, server local time)</label>
        <input id="expires_at" name="expires_at" type="datetime-local">
      </div>
      <div>
        <label for="password">Password (optional)</label>
        <input id="password" name="password" type="password" minlength="6" autocomplete="new-password" placeholder="6 characters or more">
      </div>
    </div>
    <button type="submit">Create link</button>
  </form>` : '<p class="muted">Upload a file first.</p>'}
</div>

<div class="panel">
  <h2>Links</h2>
  <table>
    <thead><tr><th>Link</th><th>Status</th><th></th></tr></thead>
    <tbody>${linkRows}</tbody>
  </table>
</div>`,
  });
}

export function passwordPage({ token, video, error = '' }) {
  return layout({
    title: 'Password required',
    body: `<div class="center">
  <h1 class="big">${escapeHtml(video.original_name)}</h1>
  <p class="sub">${formatBytes(video.size_bytes)} &middot; sha256 ${escapeHtml(video.sha256.slice(0, 16))}...</p>
  <div class="panel">
    ${error ? `<div class="flash error">${escapeHtml(error)}</div>` : ''}
    <form method="post" action="/d/${escapeHtml(token)}/unlock">
      <label for="password">This link is password protected</label>
      <input id="password" name="password" type="password" autocomplete="current-password" autofocus required>
      <p></p>
      <button type="submit">Unlock</button>
    </form>
  </div>
</div>`,
  });
}

export function linkInfoPage({ token, link, video, baseUrl }) {
  const remaining = link.max_downloads === null
    ? 'unlimited'
    : String(Math.max(0, link.max_downloads - link.download_count));
  return layout({
    title: video.original_name,
    body: `<div class="center">
  <h1 class="big">${escapeHtml(video.original_name)}</h1>
  <p class="sub">${formatBytes(video.size_bytes)} &middot; ${escapeHtml(video.mime_type)}</p>
  <div class="panel">
    <p class="muted">SHA-256 of the original file</p>
    <div class="hash">${escapeHtml(video.sha256)}</div>
    <p class="meta">Expires: ${link.expires_at ? escapeHtml(formatTime(link.expires_at)) : 'never'} &middot; Downloads left: ${escapeHtml(remaining)}</p>
    <p><a href="/d/${escapeHtml(token)}">Download the original file</a></p>
    <p class="meta">Verify it locally: <code>shasum -a 256 file</code> (macOS/Linux) or <code>certutil -hashfile file SHA256</code> (Windows).</p>
    <p class="meta url">Machine readable: <a href="${escapeHtml(`${baseUrl}/d/${token}/sha256`)}">${escapeHtml(`${baseUrl}/d/${token}/sha256`)}</a></p>
  </div>
</div>`,
  });
}
