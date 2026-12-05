# Vendored Zotero schema

`zotero-schema.json` is vendored from
`zotero/zotero-schema@70c3aa98627413d6a30dca955886eafbde085ce9`
(schema version 44), without its `locales`: the names of every field in 60
languages, 254 KB of the file's 394 KB, which nothing here reads. A record's
page loads this file in the browser to list the record's fields, so leave
`locales` out again when updating it.

The runtime reads this pinned file. Updating it is an explicit source change,
not a network side effect of building the Evidence Library.
