import { audit } from './audit.js'
import { chainDigest, hostMap, knownName, sshChain } from './ssh-config.js'
import { knownHostsText } from './ssh-files.js'
import { sshChanged } from './ssh.js'
import { sshHostStore } from './store/ssh.js'

/**
 * Stops every agent's master of `alias` from logging in again, as after a refused password or
 * host key, and shows why on the host. A report for a chain, pins or password the host no longer
 * has is ignored, so a refusal of an old password never blocks a new one.
 */
export async function noteRefusal(alias: string, digest: string, reason: string): Promise<void> {
  const hosts = await sshHostStore.list()
  const host = hosts.find((row) => row.alias === alias)
  if (host === undefined || host.password_id === null) {
    return
  }
  const names = new Set(sshChain(hostMap(hosts), alias).map(knownName))
  if (chainDigest(hosts, alias, await knownHostsText(names)) !== digest) {
    return
  }
  await refuseLogin(alias, reason)
}

/** Records why Seti stopped logging in to a host, from a master or Check host, and audits it. */
export async function refuseLogin(alias: string, reason: string): Promise<void> {
  if (!(await sshHostStore.setRefused(alias, reason))) {
    return
  }
  await audit.record({
    actor: 'system',
    kind: 'system.ssh_login_refused',
    subject_type: 'system',
    subject_id: `ssh:${alias}`,
    summary: `Stopped logging in to the ssh host ${alias} until its password is saved again or it is checked`,
    detail: { alias, reason },
  })
  await sshChanged()
}

/** Lets masters log in to a host again, once the user saved its password or Check host got in. */
export async function allowLogin(alias: string): Promise<void> {
  if (await sshHostStore.setRefused(alias, null)) {
    await sshChanged()
  }
}
