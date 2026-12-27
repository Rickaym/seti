# Media API

Stores and serves customer files.

## Uploads

`POST /v2/files` takes one file per request. Files can be up to 50 MB. Larger files go through `POST /v2/files/multipart`.

## Running it

`npm start`. Settings come from the environment, see `src/settings.js`.

## Deploying

`deploy/` holds one folder per environment.
