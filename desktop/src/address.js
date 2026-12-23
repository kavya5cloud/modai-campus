/** Pure helpers for the server address, kept apart from Electron so they can be tested. */

function isPrivateHost(host) {
  const h = host.replace(/^\[|\]$/g, "");
  return (
    h === "localhost" || h === "::1" || /\.(local|lan|internal|localhost)$/.test(h) ||
    /^(127|10)(\.\d+){3}$/.test(h) || /^192\.168(\.\d+){2}$/.test(h) || /^172\.(1[6-9]|2\d|3[01])(\.\d+){2}$/.test(h)
  );
}

/** Turn what someone typed into an origin, or throw a message they can act on. */
function parseAddress(text) {
  const raw = String(text ?? "").trim();
  if (!raw) throw new Error("Enter your modAI address.");
  let url;
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) url = new URL(raw);
    else {
      url = new URL(`https://${raw}`);
      if (isPrivateHost(url.hostname)) url = new URL(`http://${raw}`);
    }
  } catch {
    throw new Error("That doesn't look like a web address. Try something like modai.example.com.");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isPrivateHost(url.hostname))) {
    throw new Error("Use an https:// address, so your sign-in is protected.");
  }
  return url.origin;
}

function sameOrigin(a, b) {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

/** Only these may be handed to the operating system to open. */
const opensOutside = (url) => /^(https?:|mailto:)/i.test(url);

module.exports = { parseAddress, isPrivateHost, sameOrigin, opensOutside };
