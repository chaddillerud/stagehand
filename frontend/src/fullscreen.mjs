// Invoke directly from the user's click to preserve browser activation.
export async function toggleFullscreen(doc = globalThis.document) {
  try {
    const exiting = Boolean(doc?.fullscreenElement);
    const target = exiting ? doc : doc?.documentElement;
    const action = exiting ? target?.exitFullscreen : target?.requestFullscreen;
    if (typeof action !== 'function' || (!exiting && doc.fullscreenEnabled === false)) return false;
    await action.call(target);
    return true;
  } catch { return false; }
}
