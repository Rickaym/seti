import { describe, expect, it } from 'vitest'
import shapes from './fixtures/compose-requests.json' with { type: 'json' }
import { fakePolicy, request, TASK } from './policy-fake.js'
import { decide, type Decision } from './routes.js'

const own = (id: string) => ({ id, owned: true })
const foreign = (id: string) => ({ id, owned: false })
const COMPOSE = { networks: { shop_default: own('net1') }, volumes: { shop_dbdata: own('shop_dbdata') } }

interface Shape {
  method: string
  url: string
  body: Record<string, unknown>
}
const shape = (name: keyof typeof shapes): Shape => structuredClone(shapes[name])

function forwarded(decision: Decision) {
  if (decision.kind !== 'forward') {
    throw new Error('expected a forward')
  }
  return decision
}

const bodyOf = (decision: Decision) => forwarded(decision).body ?? {}
const hostOf = (decision: Decision) => bodyOf(decision).HostConfig as Record<string, unknown>

async function create(host: Record<string, unknown>, objects = {}, extra: Record<string, unknown> = {}) {
  const base = shape('cliRun')
  const body = { ...base.body, ...extra, HostConfig: { ...(base.body.HostConfig as object), ...host } }
  return decide(request('POST', base.url, body), fakePolicy(objects).policy)
}

describe('container create', () => {
  it('takes the compose app container: labelled, its bind read-only through the folder volume', async () => {
    const { url, body } = shape('createApp')
    const { policy, make } = fakePolicy(COMPOSE)
    const decision = await decide(request('POST', url, body), policy)
    const host = hostOf(decision)
    expect((bodyOf(decision).Labels as Record<string, string>)['seti.task']).toBe(TASK)
    expect(host.Binds).toEqual([])
    expect(host.Mounts).toEqual([
      {
        Type: 'volume',
        Source: expect.stringMatching(/^seti-a1b2c3d4-folder-/) as unknown,
        Target: '/src',
        ReadOnly: true,
        VolumeOptions: { NoCopy: true, Subpath: 'app' },
      },
    ])
    expect(host.PortBindings).toEqual({ '8080/tcp': [{ HostIp: '127.0.0.1', HostPort: '18080' }] })
    expect(host.Memory).toBe(1024 * 1024 * 1024)
    expect(host.NanoCpus).toBe(2_000_000_000)
    expect(host.RestartPolicy).toEqual({ Name: 'no' })
    expect(host.NetworkMode).toBe('shop_default')
    expect(make.rootVolume).toHaveBeenCalledWith({ name: expect.any(String) as unknown, root: '/work/proj' })
    expect(make.network).not.toHaveBeenCalled()
  })

  it('takes the compose db container with its own named volume', async () => {
    const { url, body } = shape('createDb')
    const { policy, make } = fakePolicy(COMPOSE)
    const host = hostOf(await decide(request('POST', url, body), policy))
    expect(host.NetworkMode).toBe('shop_default')
    expect(make.volume).not.toHaveBeenCalled()
  })

  it('keeps caps the docker CLI asked below the agent cap and gives a default network its own', async () => {
    const { url, body } = shape('cliRun')
    const { policy, make } = fakePolicy()
    const host = hostOf(await decide(request('POST', url, body), policy))
    expect(host.Memory).toBe(256 * 1024 * 1024)
    expect(host.NanoCpus).toBe(500_000_000)
    expect(host.NetworkMode).toBe('seti-a1b2c3d4')
    expect(make.network).toHaveBeenCalledWith('seti-a1b2c3d4')
  })

  it('makes a named volume that does not exist yet with the agent label', async () => {
    const { policy, make } = fakePolicy()
    const base = shape('cliRun')
    const body = { ...base.body, HostConfig: { ...(base.body.HostConfig as object), Binds: ['cache:/cache'] } }
    await decide(request('POST', base.url, body), policy)
    expect(make.volume).toHaveBeenCalledWith('cache')
  })

  it.each([
    [{ Privileged: true }, 'privileged containers'],
    [{ CapAdd: ['SYS_ADMIN'] }, 'the capability SYS_ADMIN'],
    [{ CapAdd: ['ALL'] }, 'the capability ALL'],
    [{ Devices: [{ PathOnHost: '/dev/kmsg' }] }, 'HostConfig.Devices'],
    [{ DeviceRequests: [{ Count: -1 }] }, 'HostConfig.DeviceRequests'],
    [{ DeviceCgroupRules: ['c 1:3 mr'] }, 'HostConfig.DeviceCgroupRules'],
    [{ PidMode: 'host' }, 'PidMode host'],
    [{ IpcMode: 'host' }, 'IpcMode host'],
    [{ UTSMode: 'host' }, 'UTSMode host'],
    [{ UsernsMode: 'host' }, 'UsernsMode host'],
    [{ CgroupnsMode: 'host' }, 'CgroupnsMode host'],
    [{ NetworkMode: 'host' }, 'NetworkMode host'],
    [{ SecurityOpt: ['seccomp=unconfined'] }, 'seccomp=unconfined'],
    [{ SecurityOpt: ['apparmor=unconfined'] }, 'apparmor=unconfined'],
    [{ Runtime: 'nvidia' }, 'the runtime nvidia'],
    [{ CgroupParent: '/system.slice' }, 'HostConfig.CgroupParent'],
    [{ MaskedPaths: [] }, 'masked paths'],
    [{ Sysctls: { 'kernel.shmmax': '1' } }, 'HostConfig.Sysctls'],
    [{ LogConfig: { Type: 'syslog', Config: { 'syslog-address': 'tcp://127.0.0.1:514' } } }, 'the log driver syslog'],
    [{ PublishAllPorts: true }, 'publishing every port'],
    // eslint-disable-next-line sonarjs/no-hardcoded-ip -- a LAN address a port must never bind
    [{ PortBindings: { '80/tcp': [{ HostIp: '10.0.0.5', HostPort: '80' }] } }, 'publishing on 10.0.0.5'],
    [{ OomKillDisable: true }, 'turning the OOM killer off'],
    [{ CpuQuota: 900000 }, 'CPU quota'],
    [{ VolumeDriver: 'nfs' }, 'the volume driver nfs'],
    [{ SomethingNew: 'on' }, 'HostConfig.SomethingNew'],
  ])('refuses %j', async (host, words) => {
    await expect(create(host)).rejects.toThrow(words)
  })

  it.each([
    ['/etc:/x', 'a bind of /etc'],
    ['/:/host', 'a bind of /'],
    ['/var/run/docker.sock:/var/run/docker.sock', 'a bind of /var/run/docker.sock'],
    ['/work/proj/../secrets:/x', 'a bind of /work/secrets'],
    ['/work/project2:/x', 'a bind of /work/project2'],
    ['relative/dir:/x', 'the volume name relative/dir'],
    ['/work/proj:/x:rshared', 'the bind option rshared'],
  ])('refuses the bind %s', async (bind, words) => {
    await expect(create({ Binds: [bind] })).rejects.toThrow(words)
  })

  it('refuses mounts that bind host paths or reach a volume driver', async () => {
    await expect(create({ Mounts: [{ Type: 'bind', Source: '/proc', Target: '/p' }] })).rejects.toThrow('/proc')
    const driver = { Type: 'volume', Source: 'v', Target: '/v', VolumeOptions: { DriverConfig: { Name: 'local' } } }
    await expect(create({ Mounts: [driver] })).rejects.toThrow('DriverConfig')
    await expect(create({ Mounts: [{ Type: 'image', Source: 'x', Target: '/i' }] })).rejects.toThrow('type image')
  })

  it("refuses another container's volumes, network namespace and named volumes", async () => {
    const objects = { containers: { theirs: foreign('c9') }, volumes: { pgdata: foreign('pgdata') } }
    await expect(create({ VolumesFrom: ['theirs'] }, objects)).rejects.toThrow('the container theirs')
    await expect(create({ NetworkMode: 'container:theirs' }, objects)).rejects.toThrow('the container theirs')
    await expect(create({ Binds: ['pgdata:/data'] }, objects)).rejects.toThrow('the volume pgdata')
    await expect(
      create({ NetworkMode: 'freya_default' }, { networks: { freya_default: foreign('n') } }),
    ).rejects.toThrow('the network freya_default')
  })

  it('stops at the container cap and refuses a Config field it does not know', async () => {
    await expect(create({}, { count: 20 })).rejects.toThrow('more than 20 containers')
    await expect(create({}, {}, { Brand: 'new' })).rejects.toThrow('Config.Brand')
  })
})

describe('the agent reaches only its own objects', () => {
  const objects = {
    containers: { mine: own('full-mine'), theirs: foreign('full-theirs') },
    execs: { e1: 'mine', e2: 'theirs' },
  }

  it('acts on its own container by its full id', async () => {
    const decision = await decide(request('POST', '/v1.57/containers/mine/stop?t=1'), fakePolicy(objects).policy)
    expect(forwarded(decision).path).toBe('/containers/full-mine/stop')
  })

  it.each([
    ['GET', '/containers/theirs/json'],
    ['GET', '/containers/theirs/logs'],
    ['POST', '/containers/theirs/stop'],
    ['POST', '/containers/theirs/kill'],
    ['DELETE', '/containers/theirs'],
    ['POST', '/containers/theirs/exec'],
    ['POST', '/exec/e2/start'],
    ['PUT', '/containers/theirs/archive'],
  ])('refuses %s %s on a container it did not make', async (method, path) => {
    await expect(decide(request(method, path), fakePolicy(objects).policy)).rejects.toThrow('not one of them')
  })

  it('answers 404 for a container that does not exist rather than forwarding the name', async () => {
    await expect(decide(request('DELETE', '/containers/ghost'), fakePolicy(objects).policy)).rejects.toMatchObject({
      status: 404,
    })
  })

  it('refuses a privileged exec and takes the one compose sends', async () => {
    const { body } = shape('execCreate')
    const policy = fakePolicy(objects).policy
    await expect(
      decide(request('POST', '/containers/mine/exec', { ...body, Privileged: true }), policy),
    ).rejects.toThrow('privileged exec')
    expect(forwarded(await decide(request('POST', '/containers/mine/exec', body), policy)).path).toBe(
      '/containers/full-mine/exec',
    )
  })

  it.each(['/containers/json?all=1', '/networks', '/volumes', '/events', '/containers/prune'])(
    'adds its label filter to %s, keeping the filters sent',
    async (url) => {
      const filters = encodeURIComponent(JSON.stringify({ label: { 'com.docker.compose.project=shop': true } }))
      const method = url.endsWith('prune') ? 'POST' : 'GET'
      const decision = forwarded(
        await decide(request(method, `${url}${url.includes('?') ? '&' : '?'}filters=${filters}`), fakePolicy().policy),
      )
      expect(JSON.parse(decision.query.get('filters') ?? '{}')).toEqual({
        label: { 'com.docker.compose.project=shop': true, [`seti.task=${TASK}`]: true },
      })
    },
  )
})

describe('networks and volumes', () => {
  it('labels the network and volume compose creates', async () => {
    const network = shape('networkCreate')
    const volume = shape('volumeCreate')
    const policy = fakePolicy().policy
    expect(bodyOf(await decide(request('POST', network.url, network.body), policy)).Labels as object).toMatchObject({
      'seti.task': TASK,
    })
    expect(bodyOf(await decide(request('POST', volume.url, volume.body), policy)).Labels as object).toMatchObject({
      'seti.task': TASK,
    })
  })

  it.each([
    [{ Name: 'lan', Driver: 'macvlan', Options: { parent: 'eth0' } }, 'the network driver macvlan'],
    [{ Name: 'b', Options: { 'com.docker.network.bridge.name': 'docker0' } }, 'the network option'],
    [{ Name: 'seti-0000', Driver: 'bridge' }, 'names starting with seti-'],
    [{ Name: 'i', Ingress: true }, 'NetworkCreate.Ingress'],
  ])('refuses the network %j', async (body, words) => {
    await expect(decide(request('POST', '/networks/create', body), fakePolicy().policy)).rejects.toThrow(words)
  })

  it('refuses a volume with driver options, which can bind a host path', async () => {
    const body = { Name: 'evil', DriverOpts: { type: 'none', o: 'bind', device: '/' } }
    await expect(decide(request('POST', '/volumes/create', body), fakePolicy().policy)).rejects.toThrow(
      'driver options',
    )
  })
})

describe('images and builds', () => {
  const images = { 'mine:1': { Config: { Labels: { 'seti.task': TASK } }, RepoDigests: [] } }

  it('pulls by name and refuses registries on this machine or a URL import', async () => {
    const policy = fakePolicy().policy
    await expect(decide(request('POST', '/images/create?fromImage=busybox&tag=1.36'), policy)).resolves.toBeDefined()
    await expect(decide(request('POST', '/images/create?fromImage=localhost:5000/x&tag=1'), policy)).rejects.toThrow(
      'pulling from localhost',
    )
    // eslint-disable-next-line sonarjs/no-hardcoded-ip -- a registry on the local network
    const lan = '10.0.0.4'
    await expect(decide(request('POST', `/images/create?fromImage=${lan}:5000/x`), policy)).rejects.toThrow(lan)
    await expect(decide(request('POST', '/images/create?fromSrc=http://127.0.0.1:3006/x'), policy)).rejects.toThrow(
      'fromSrc',
    )
  })

  it('never replaces or removes an image the agent did not make', async () => {
    const theirs = { 'app:dev': { Config: { Labels: {} }, RepoDigests: [] }, ...images }
    const policy = fakePolicy({ images: theirs }).policy
    await expect(decide(request('POST', '/images/create?fromImage=app&tag=dev'), policy)).rejects.toThrow('app:dev')
    await expect(decide(request('POST', '/images/busybox:1.36/tag?repo=app&tag=dev'), policy)).rejects.toThrow(
      'app:dev',
    )
    await expect(decide(request('DELETE', '/images/app:dev'), policy)).rejects.toThrow('did not build')
    await expect(decide(request('DELETE', '/images/mine:1'), policy)).resolves.toBeDefined()
  })

  it('takes a classic build with its label and caps, and refuses BuildKit and host options', async () => {
    const policy = fakePolicy().policy
    const decision = await decide(
      request(
        'POST',
        '/build?dockerfile=Dockerfile&labels=%7B%22a%22%3A%22b%22%7D&t=shop-app&version=1&memory=99999999999',
      ),
      policy,
    )
    if (decision.kind !== 'build') {
      throw new Error('expected a build')
    }
    expect(JSON.parse(decision.build.query.get('labels') ?? '{}')).toEqual({ a: 'b', 'seti.task': TASK })
    expect(decision.build.query.get('memory')).toBe(String(1024 * 1024 * 1024))
    for (const option of ['version=2', 'networkmode=host', 'remote=https://example.com/x.git', 'pull=1', 'outputs=x']) {
      await expect(decide(request('POST', `/build?${option}`), policy)).rejects.toThrow("Seti's Docker access")
    }
  })
})

describe('endpoints outside the allowlist', () => {
  it.each([
    ['POST', '/swarm/init'],
    ['GET', '/plugins'],
    ['GET', '/system/df'],
    ['POST', '/images/prune'],
    ['POST', '/build/prune'],
    ['POST', '/session'],
    ['POST', '/grpc'],
    ['POST', '/secrets/create'],
    ['GET', '/configs'],
    ['GET', '/containers/mine/attach/ws'],
    ['POST', '/images/load'],
    ['POST', '/commit'],
    ['POST', '/auth'],
    ['POST', '/images/busybox/push'],
    ['GET', '/containers/../images/load'],
  ])('refuses %s %s', async (method, path) => {
    await expect(decide(request(method, path), fakePolicy().policy)).rejects.toThrow(
      "Seti's Docker access does not allow",
    )
  })
})
