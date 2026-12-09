---
name: mail
description: Search mail, read messages and attachments, and prepare drafts.
---

Use `list_mail_folders` for folder IDs and `search_mail` for cached subjects and previews. Read a message with `dela read_resource '{"ref":{"type":"mail","id":123}}'`.

Pass the attachment reference to `read_document` to read it or to `copy_file_to_project` to keep a local copy. Use `prepare_email` to create a draft the user can review and send.
