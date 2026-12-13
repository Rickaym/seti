/** A repo registered before Seti dropped the registry; older agents' rows still name one. */
export interface Repo {
  id: string
  slug: string
  path: string
  base_branch: string
  created_at: string
}

export type RepoRef = Pick<Repo, 'id' | 'slug'>
