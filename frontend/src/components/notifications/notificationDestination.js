const VALID_ROUTES = [
  /^\/dashboard$/,
  /^\/groups(?:\/[A-Za-z0-9_-]+)?$/,
  /^\/chat(?:\/[A-Za-z0-9_-]+)?$/,
  /^\/resources$/,
  /^\/tasks$/,
  /^\/focus$/,
  /^\/calendar$/,
  /^\/notifications$/,
  /^\/profile$/,
  /^\/admin\/users$/,
]

const isValidInternalRoute = (route) =>
  typeof route === 'string' &&
  route.startsWith('/') &&
  !route.startsWith('//') &&
  !route.includes('\\') &&
  VALID_ROUTES.some((pattern) => pattern.test(route))

export default function getNotificationDestination(notification) {
  const explicitRoute = notification?.route || notification?.metadata?.route
  if (isValidInternalRoute(explicitRoute)) return explicitRoute

  const groupId =
    typeof notification?.groupId === 'object'
      ? notification.groupId?._id || notification.groupId?.id
      : notification?.groupId
  if (notification?.type === 'mention') return '/chat'
  if (typeof groupId === 'string' && /^[a-f\d]{24}$/i.test(groupId)) {
    return `/groups/${groupId}`
  }
  return null
}
