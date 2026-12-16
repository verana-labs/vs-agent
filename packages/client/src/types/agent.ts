export interface AgentInfo {
  did?: string
  /** DIDComm service endpoints of the agent, as published in its DID Document */
  endpoints: string[]
  version: string
}

export interface Liveness {
  status: 'live'
}

export interface Readiness {
  status: 'ready'
}
