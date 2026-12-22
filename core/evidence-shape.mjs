export function exact(value, fields) {
  return (
    value !== null &&
    typeof value === "object" &&
    Object.keys(value).length === fields.length &&
    fields.every((key) => Object.hasOwn(value, key))
  );
}

// Adapter objects can carry members that JSON ignores or evaluates.
export function enumerableData(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor?.enumerable && Object.hasOwn(descriptor, "value");
}

export function exactJsonRecord(value, fields) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype &&
    Reflect.ownKeys(value).length === fields.length &&
    fields.every((key) => enumerableData(value, key))
  );
}
