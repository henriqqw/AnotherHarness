/**
 * Virtual root of the worker host's in-memory filesystem. Kept
 * in one module so the process shim, the path/os shims, and the VFS image
 * collector cannot drift apart.
 */

/** Virtual filesystem root; `process.cwd()` and every absolute path start here. */
export const SQUID_ROOT = '/squid'

/** `$SQUID_HOME`: durable-state directory inside the image. */
export const SQUID_HOME = `${SQUID_ROOT}/home`

/** Flat, symlink-free package tree resolved by the worker module loader. */
export const SQUID_NODE_MODULES = `${SQUID_ROOT}/node_modules`

/** Directory holding the composed cordis.yml. */
export const SQUID_CONFIG = `${SQUID_ROOT}/config`

/** Default (empty) workspace directory. */
export const SQUID_WORKSPACE = `${SQUID_ROOT}/workspace`

/** Temporary directory reported by `os.tmpdir()`. */
export const SQUID_TMP = `${SQUID_ROOT}/tmp`
