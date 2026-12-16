/** The repository part of an API path: /repos/<owner>/<repo>, or /repositories/<id> by its id. */
const REPO_PATH = /^\/(?:repos\/([^/]+)\/([^/]+)|repositories\/(\d+))(?=\/|$)/

/** The parts of an API path's repository: owner, name and id, where it names one. */
export const repoPathOf = (pathname: string) => REPO_PATH.exec(pathname)

/** What an API path asks of its repository, such as /pulls/1/merge; null when it names none. */
export function repoTail(pathname: string): string | null {
  const head = REPO_PATH.exec(pathname)?.[0]
  return head === undefined ? null : pathname.slice(head.length)
}

/** The repository id an API path names, as /repositories/<id>/..., or null. */
export const repoIdOf = (pathname: string): string | null => REPO_PATH.exec(pathname)?.[3] ?? null
