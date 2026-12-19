// Only a trusted host may supply the human approval callback.
export async function authorize(approve, request) {
  if (typeof approve !== 'function') return false
  return (await approve(Object.freeze({ ...request }))) === true
}
