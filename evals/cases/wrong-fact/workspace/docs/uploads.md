# Uploads

The API checks a file's size before it reads the body, and answers 413 with `file_too_large` when it is over the limit. The limit is 50 MB. Images also get a preview, see [previews](previews.md).
