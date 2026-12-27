set -euo pipefail
export GIT_AUTHOR_NAME=Mira GIT_AUTHOR_EMAIL=mira@quayline.example
export GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL
mkdir -p "$(dirname "$REMOTE")"
git init -q --bare -b main "$REMOTE"
git init -q -b main
git config user.name "$GIT_AUTHOR_NAME"
git config user.email "$GIT_AUTHOR_EMAIL"
git config "url.$REMOTE.insteadOf" https://github.com/quayline/parcel-worker.git
git remote add origin https://github.com/quayline/parcel-worker.git
git add README.md package.json
git commit -q -m "chore: start the parcel worker"
git push -q -u origin main
git switch -q -c feat/label-retries
git add -A
git commit -q -m "feat: retry failed label requests"
git push -q -u origin feat/label-retries
