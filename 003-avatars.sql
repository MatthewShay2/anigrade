-- Profile pictures: the old "icon" slot is now part of the "pic" slot (the same four items, same ids,
-- so past purchases still count). The twelve emblems also live under equipped->'pic', so no new column is needed.
update users set equipped = (equipped - 'icon') || jsonb_build_object('pic', coalesce(equipped->>'pic', equipped->>'icon'))
  where equipped ? 'icon';
