export function exact(value, fields) {
  return (
    value !== null &&
    typeof value === "object" &&
    Object.keys(value).length === fields.length &&
    fields.every((key) => Object.hasOwn(value, key))
  );
}
