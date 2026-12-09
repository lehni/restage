-- A movie with a member in each of its two cast libraries, generated in
-- casts-host.dir, whose second one is named "items".
on generate
  inside = new(#field)
  inside.name = "inside"
  inside.text = "inside"
  item = new(#field, castLib("items"))
  item.name = "item"
  item.text = "item"
end
