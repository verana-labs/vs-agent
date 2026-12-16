import { ApiProperty } from '@nestjs/swagger'

export class AgentInfoDto {
  @ApiProperty({
    type: String,
    description: 'DID of the agent, created on its first startup',
    example: 'did:webvh:QmScid:agent.example.com',
    required: false,
  })
  did?: string

  @ApiProperty({
    type: [String],
    description:
      'DIDComm service endpoints of this agent, as published in its DID Document. A controller ' +
      'uses them to check which host and path the agent is reachable on, before it trusts a ' +
      'deployment with peers.',
    example: ['wss://agent.example.com/didcomm'],
  })
  endpoints!: string[]

  @ApiProperty({
    type: String,
    description: 'Running application version',
    example: '1.8.1',
  })
  version!: string
}
