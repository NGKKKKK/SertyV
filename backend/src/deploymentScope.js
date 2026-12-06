export function deploymentScope(config) {
  const contractScope = `${config.chainId}:${config.contractAddress.toLowerCase()}`
  return config.deploymentId ? `${contractScope}:${config.deploymentId}` : contractScope
}
