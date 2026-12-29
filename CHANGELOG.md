# Changelog

## [2.1.1](https://github.com/verana-labs/vs-agent/compare/v2.1.0...v2.1.1) (2026-12-29)


### Bug Fixes

* **openid4vc:** run the changes of a status list of a wallet one at a time ([#910](https://github.com/verana-labs/vs-agent/issues/910)) ([68c7c1e](https://github.com/verana-labs/vs-agent/commit/68c7c1e7cf8553c573f50edb9e73d4c814c51e7d))
* **vs-agent:** run the AnonCreds revocations of a wallet one at a time ([#908](https://github.com/verana-labs/vs-agent/issues/908)) ([5d2939c](https://github.com/verana-labs/vs-agent/commit/5d2939c64e683592ae0bfce70b72a3bd09ccfd89))
* **vt-flow:** keep the flow when the VS-CONN-VS exemption check cannot run ([#905](https://github.com/verana-labs/vs-agent/issues/905)) ([94406d8](https://github.com/verana-labs/vs-agent/commit/94406d820c4417c0fd6dbea30b19da8e29baf7a9))

## [2.1.0](https://github.com/verana-labs/vs-agent/compare/v2.0.0...v2.1.0) (2026-12-18)


### Features

* bump credo-ts ([#899](https://github.com/verana-labs/vs-agent/issues/899)) ([6fcd619](https://github.com/verana-labs/vs-agent/commit/6fcd619b4d1916a7b90c4c55cba5357fef4c27c4))
* **openid4vc:** add issuer.dpopRequired to accept wallets without DPoP ([#903](https://github.com/verana-labs/vs-agent/issues/903)) ([f5ef758](https://github.com/verana-labs/vs-agent/commit/f5ef758dbad9006a20e7ee634983dbb152228203))
* **vs-agent:** add a CORS origin allowlist for the admin API ([#889](https://github.com/verana-labs/vs-agent/issues/889)) ([d28beb3](https://github.com/verana-labs/vs-agent/commit/d28beb36e43d41dc802e286ed6985f845b72c83c))
* **vs-agent:** load external plugin packages named in VS_AGENT_PLUGIN_PACKAGES ([#858](https://github.com/verana-labs/vs-agent/issues/858)) ([e044797](https://github.com/verana-labs/vs-agent/commit/e0447974aaba569dbcb7251ca65028e66d8e287c))


### Bug Fixes

* **agent-sdk:** keep the linked VP of the credential that replaced a revoked one ([#893](https://github.com/verana-labs/vs-agent/issues/893)) ([1266763](https://github.com/verana-labs/vs-agent/commit/12667630399f38f92278bb8140248718f87d110c))
* let a validated applicant reconnect for its ECS credential ([#901](https://github.com/verana-labs/vs-agent/issues/901)) ([bfe9a14](https://github.com/verana-labs/vs-agent/commit/bfe9a14c39c1838ecec6ce7317d004b9354e8413))
* skip the issuer entries of an archived schema or Ecosystem at startup ([#894](https://github.com/verana-labs/vs-agent/issues/894)) ([aecbc24](https://github.com/verana-labs/vs-agent/commit/aecbc240cad9171e2d56d511bae47ef72ca2abf0))
* **vs-agent:** allow no cross-origin call to the admin API with an empty origin list ([#896](https://github.com/verana-labs/vs-agent/issues/896)) ([25cd8a8](https://github.com/verana-labs/vs-agent/commit/25cd8a848b8aa48ef6f699872391cff6860f193b))

## [2.0.0](https://github.com/verana-labs/vs-agent/compare/v1.12.0...v2.0.0) (2026-12-02)


### ⚠ BREAKING CHANGES

* remove the internal SDK events that no code listens to, and their model classes ([#876](https://github.com/verana-labs/vs-agent/issues/876))
* refuse Direct Issuance of a schema that is not PERMISSIONLESS ([#851](https://github.com/verana-labs/vs-agent/issues/851))
* replace the 2060.io DIDComm extension modules by the new credo-ts ones ([#809](https://github.com/verana-labs/vs-agent/issues/809))
* **vs-agent:** add standalone invitations and invitation records ([#804](https://github.com/verana-labs/vs-agent/issues/804))
* **vs-agent:** bind the admin auth challenge to the agent audience ([#768](https://github.com/verana-labs/vs-agent/issues/768))
* **vt-flow:** drive onboarding from request to credential through the admin API ([#761](https://github.com/verana-labs/vs-agent/issues/761))
* remove the v1 administration api and move the clients to v2 ([#733](https://github.com/verana-labs/vs-agent/issues/733))
* **vt-flow:** add the flow record fields a backend needs to drive a flow ([#745](https://github.com/verana-labs/vs-agent/issues/745))
* **openid4vc:** ship the plugin in the standard image on /v2/openid4vc ([#725](https://github.com/verana-labs/vs-agent/issues/725))
* **vs-agent:** add parentConnectionId and outOfBandId to the v2 connection record ([#717](https://github.com/verana-labs/vs-agent/issues/717))
* remove legacy Indy formats, Connections handshake and expired migrations ([#726](https://github.com/verana-labs/vs-agent/issues/726))
* anoncreds apply the trust decision to received presentations ([#700](https://github.com/verana-labs/vs-agent/issues/700))
* enforce the issuer and verifier Participant authorization per requested attribute group ([#697](https://github.com/verana-labs/vs-agent/issues/697))
* **vs-agent:** align the container env vars with the v4 spec ([#699](https://github.com/verana-labs/vs-agent/issues/699))
* **vs-agent:** add the chat and mrtd modules to the v2 didcomm api ([#692](https://github.com/verana-labs/vs-agent/issues/692))
* **vs-agent:** read VPR state through the indexer, not the ledger RPC ([#686](https://github.com/verana-labs/vs-agent/issues/686))
* anoncreds trust decision service credentialschema derivation and present time participant check ([#695](https://github.com/verana-labs/vs-agent/issues/695))
* anoncreds publish the anoncreds schema of a vtjsc ([#691](https://github.com/verana-labs/vs-agent/issues/691))
* **vs-agent:** align the vpr.notification payload with the spec ([#681](https://github.com/verana-labs/vs-agent/issues/681))
* **vs-agent:** return the invitation object instead of an agent-built url ([#684](https://github.com/verana-labs/vs-agent/issues/684))
* exposed anoncreds service in did document should correspond to the did method used ([#670](https://github.com/verana-labs/vs-agent/issues/670))
* **vs-agent:** carry the flow record in the vt.flows event ([#669](https://github.com/verana-labs/vs-agent/issues/669))
* **vs-agent:** drop callbackUrl and ref from createPresentationRequest ([#667](https://github.com/verana-labs/vs-agent/issues/667))
* **vs-agent:** align webhook event delivery with the Events API ([#663](https://github.com/verana-labs/vs-agent/issues/663))
* add getFlow and state fields to flow records ([#660](https://github.com/verana-labs/vs-agent/issues/660))
* **vs-agent:** compose ECS credential claims from ECS_CLAIMS_* and drop the self-TR example registry ([#649](https://github.com/verana-labs/vs-agent/issues/649))
* **vs-agent:** single port admin API with trusted network classification ([#637](https://github.com/verana-labs/vs-agent/issues/637))
* **vs-agent:** derive, create and publish the public DID at startup ([#634](https://github.com/verana-labs/vs-agent/issues/634))
* **vs-agent:** admin API v2 vt flows and service endpoints ([#626](https://github.com/verana-labs/vs-agent/issues/626))
* require a VERIFIED trust outcome in the VS-CONN-VS gate ([#596](https://github.com/verana-labs/vs-agent/issues/596))
* **vs-agent:** remove AGENT_DIDCOMM_VERSIONS ([#627](https://github.com/verana-labs/vs-agent/issues/627))
* bump resolve-version in CI
* **vt-flow:** anchor the signed credential digest via verre ([#565](https://github.com/verana-labs/vs-agent/issues/565))
* **vs-agent:** rename self-issued org env vars to v4 names ([#567](https://github.com/verana-labs/vs-agent/issues/567))
* **vs-agent:** enforce required v4 env config ([#527](https://github.com/verana-labs/vs-agent/issues/527))

### Features

* add getFlow and state fields to flow records ([#660](https://github.com/verana-labs/vs-agent/issues/660)) ([bb3107b](https://github.com/verana-labs/vs-agent/commit/bb3107b4c5b08e68ab9d361690882a9532164fd3))
* add the missing accept methods to the v2 didcomm controllers ([#661](https://github.com/verana-labs/vs-agent/issues/661)) ([e32ece9](https://github.com/verana-labs/vs-agent/commit/e32ece921795b1b08c105830e187b6600643a07c))
* admin api add a v2 api router ([#621](https://github.com/verana-labs/vs-agent/issues/621)) ([3220c91](https://github.com/verana-labs/vs-agent/commit/3220c91a2f6dfa8c3bd6ed404e0f01928d2005af))
* admin api anoncreds credential definitions ([#643](https://github.com/verana-labs/vs-agent/issues/643)) ([9d82be7](https://github.com/verana-labs/vs-agent/commit/9d82be77b713c401b4dbfabfa668f8543ccb568b))
* admin api anoncreds credential revocation ([#648](https://github.com/verana-labs/vs-agent/issues/648)) ([ce4e123](https://github.com/verana-labs/vs-agent/commit/ce4e12370f7306c9232f5fbf3876a7bdc4db2d8b))
* admin api didcomm connection methods ([#639](https://github.com/verana-labs/vs-agent/issues/639)) ([19768fc](https://github.com/verana-labs/vs-agent/commit/19768fcd8f54eeb5d35ece85fa4325e7d06c703c))
* admin api didcomm presentations ([#640](https://github.com/verana-labs/vs-agent/issues/640)) ([150b656](https://github.com/verana-labs/vs-agent/commit/150b656256bbf0ca6076dcb1c494066d783764c8))
* admin api implement vsa adm ag info ([#629](https://github.com/verana-labs/vs-agent/issues/629)) ([493d1de](https://github.com/verana-labs/vs-agent/commit/493d1de0f4e01210308945e4b6d4ddb4960d6753))
* admin api revocation registries ([#647](https://github.com/verana-labs/vs-agent/issues/647)) ([e808666](https://github.com/verana-labs/vs-agent/commit/e808666f0408ade04f0fcdfae3fd7b8b8ce9eb67))
* admin api v2 liveness and readiness probes ([#624](https://github.com/verana-labs/vs-agent/issues/624)) ([29b2b5b](https://github.com/verana-labs/vs-agent/commit/29b2b5be0d3e9c176dd31ad9fd82b6a22b78cecf))
* **admin-api:** serve deleteCredentialExchange on the v2 DIDComm API ([#796](https://github.com/verana-labs/vs-agent/issues/796)) ([9baff97](https://github.com/verana-labs/vs-agent/commit/9baff971d7c3cf6cf6048d0cd6f97b48413f23d9))
* **agent-sdk:** display metadata in the SD-JWT VC Type Metadata ([#782](https://github.com/verana-labs/vs-agent/issues/782)) ([0f5ea65](https://github.com/verana-labs/vs-agent/commit/0f5ea65f10ae53739099c2872fef965057797340))
* **agent-sdk:** query the features of a peer again when it reuses its connection ([#860](https://github.com/verana-labs/vs-agent/issues/860)) ([a2ee133](https://github.com/verana-labs/vs-agent/commit/a2ee13307dce6a8af98f9be183eba87db90dbbd5))
* **agent-sdk:** serve the ECS badge schema and 404 unknown schemaIds ([#573](https://github.com/verana-labs/vs-agent/issues/573)) ([217d984](https://github.com/verana-labs/vs-agent/commit/217d9849ec50bdfa9f195c8fa3399d57f68b8a43))
* anoncreds apply the trust decision to received presentations ([#700](https://github.com/verana-labs/vs-agent/issues/700)) ([8bbfffc](https://github.com/verana-labs/vs-agent/commit/8bbfffc5f9cbffbc64f64ff2856e21244cf38eeb))
* anoncreds check the issuer before you accept an offer check the verifier before you present ([#698](https://github.com/verana-labs/vs-agent/issues/698)) ([89c12ad](https://github.com/verana-labs/vs-agent/commit/89c12ad45135dbbf096e83ff5b48f3e6d408d06b))
* anoncreds publish the anoncreds schema of a vtjsc ([#691](https://github.com/verana-labs/vs-agent/issues/691)) ([d7f37f2](https://github.com/verana-labs/vs-agent/commit/d7f37f21ef759c240e5e8616cea71108ddeda4f2))
* anoncreds trust decision service credentialschema derivation and present time participant check ([#695](https://github.com/verana-labs/vs-agent/issues/695)) ([0562ff3](https://github.com/verana-labs/vs-agent/commit/0562ff31f014b93ebca809e6453488804d534ffc))
* bump credo-ts ([#828](https://github.com/verana-labs/vs-agent/issues/828)) ([517cd05](https://github.com/verana-labs/vs-agent/commit/517cd05b542ab5948b904ca7d47c5a3355c39f3d))
* bump credo-ts to 0.8.0-alpha-20261127091731 ([#866](https://github.com/verana-labs/vs-agent/issues/866)) ([15e87c4](https://github.com/verana-labs/vs-agent/commit/15e87c42d66c1ba606ee18371c0c962ddaf0551d))
* bump credo-ts to latest alpha ([#849](https://github.com/verana-labs/vs-agent/issues/849)) ([e2adeee](https://github.com/verana-labs/vs-agent/commit/e2adeeebb4d813b1793e67a132c6f4af6c3ca6a5))
* **chart:** make the PostgreSQL PVC, the cluster issuer and the service links configurable ([#871](https://github.com/verana-labs/vs-agent/issues/871)) ([33fb96c](https://github.com/verana-labs/vs-agent/commit/33fb96c821f3d095ebf500f6ce8b20469cc63e7b))
* **charts:** add health probes to the PostgreSQL sidecar and the chatbot ([#883](https://github.com/verana-labs/vs-agent/issues/883)) ([46a3e5e](https://github.com/verana-labs/vs-agent/commit/46a3e5e7d9d8cb1b42364dffde473857d998613e))
* **charts:** publish the public route as an HTTPRoute when asked ([#865](https://github.com/verana-labs/vs-agent/issues/865)) ([3a1a30b](https://github.com/verana-labs/vs-agent/commit/3a1a30b68a629b7a4b33cb0ab0539d8fdfedc74b))
* **chatbot:** add GET /invitation and GET /health to the demo chatbot ([#819](https://github.com/verana-labs/vs-agent/issues/819)) ([a4d2fe2](https://github.com/verana-labs/vs-agent/commit/a4d2fe222160718f8ff51ed40539658a8387de28))
* **chatbot:** demo chatbot test commands and action echo ([#826](https://github.com/verana-labs/vs-agent/issues/826)) ([fefb39e](https://github.com/verana-labs/vs-agent/commit/fefb39eb4804485b6d7cc7aaa3c5388a7601827f))
* **chatbot:** resolve the credential definition at startup from JSON_SCHEMA_CREDENTIAL_ID ([#854](https://github.com/verana-labs/vs-agent/issues/854)) ([94bdfd4](https://github.com/verana-labs/vs-agent/commit/94bdfd41c6a5c5279f04d27ffe71b2f4af1e629c))
* **chatbot:** send each media type and echo the media that it receives ([#821](https://github.com/verana-labs/vs-agent/issues/821)) ([1b45758](https://github.com/verana-labs/vs-agent/commit/1b457588fd0f3118d60a0f55e390dfb191bc58e9))
* **didcomm:** report the issuer and the claims of each presented crdential in the presentation record ([#837](https://github.com/verana-labs/vs-agent/issues/837)) ([9da7b80](https://github.com/verana-labs/vs-agent/commit/9da7b8019341673d9c6de49d0d3a3421bb2d30b9))
* enforce the issuer and verifier Participant authorization per requested attribute group ([#697](https://github.com/verana-labs/vs-agent/issues/697)) ([1f4f776](https://github.com/verana-labs/vs-agent/commit/1f4f776881198cce25a041abc30fed70691e3d76))
* exposed anoncreds service in did document should correspond to the did method used ([#670](https://github.com/verana-labs/vs-agent/issues/670)) ([1e8d34e](https://github.com/verana-labs/vs-agent/commit/1e8d34ef87c7aae900ef9927532c65e835daeb3c))
* helm chart and deployment configuration using v2 ([#651](https://github.com/verana-labs/vs-agent/issues/651)) ([49ebbda](https://github.com/verana-labs/vs-agent/commit/49ebbda8b65309baea5360b8bbcace8368baf633))
* implement api key set pagination ([#646](https://github.com/verana-labs/vs-agent/issues/646)) ([94b15f7](https://github.com/verana-labs/vs-agent/commit/94b15f76061a0d68b99e93f20df63ff5532487c4))
* implement the didcomm decline methods and the declined state ([#662](https://github.com/verana-labs/vs-agent/issues/662)) ([7659ee1](https://github.com/verana-labs/vs-agent/commit/7659ee1b5d96eb4a6d25c2784e258f67ba104b19))
* implement v2 credential exchanges ([#644](https://github.com/verana-labs/vs-agent/issues/644)) ([a51ca56](https://github.com/verana-labs/vs-agent/commit/a51ca5692bc2024f90e2e72ca895b6fdfad09520))
* invitations v2 docs, model types and client method ([#734](https://github.com/verana-labs/vs-agent/issues/734)) ([4d1fdac](https://github.com/verana-labs/vs-agent/commit/4d1fdac3835ecbf639ee06f68a9e188be55b36b1))
* **openid4vc:** decide OpenID4VP trust on the eight steps of the spec ([#766](https://github.com/verana-labs/vs-agent/issues/766)) ([19dabf9](https://github.com/verana-labs/vs-agent/commit/19dabf93d396c87b8f0bc4ea0dfc49abb80402ba))
* **openid4vc:** derive credential types from the VPR ([#762](https://github.com/verana-labs/vs-agent/issues/762)) ([ecff89e](https://github.com/verana-labs/vs-agent/commit/ecff89eb449952d29c43032b2d5a69cdacee42c6))
* **openid4vc:** emit credential exchange and presentation state events ([#769](https://github.com/verana-labs/vs-agent/issues/769)) ([828a637](https://github.com/verana-labs/vs-agent/commit/828a637db4f3b0c1aa79d0aa2499660987ebff1a))
* **openid4vc:** make the lifetime of credential offers and presentation requests configurable ([#823](https://github.com/verana-labs/vs-agent/issues/823)) ([5f5ae2c](https://github.com/verana-labs/vs-agent/commit/5f5ae2c4a7d02fd7b19928a3b4ff4ef78b99c0b3))
* **openid4vc:** serve the SD-JWT VC Type Metadata of each VTJSC ([#763](https://github.com/verana-labs/vs-agent/issues/763)) ([5fbc682](https://github.com/verana-labs/vs-agent/commit/5fbc68263b08b660bcf491429a9fa1f441a16f78))
* **openid4vc:** ship the plugin in the standard image on /v2/openid4vc ([#725](https://github.com/verana-labs/vs-agent/issues/725)) ([8d0dab3](https://github.com/verana-labs/vs-agent/commit/8d0dab35e603d279ee5b26e59a5b8a595214fe81))
* **openid4vc:** Token Status Lists and credential revocation ([#817](https://github.com/verana-labs/vs-agent/issues/817)) ([fba017c](https://github.com/verana-labs/vs-agent/commit/fba017cc6caddbf2d47c5b0a57bd728aa11c5d69))
* **plugin-chat:** send and report the parent thread of user profiles ([#880](https://github.com/verana-labs/vs-agent/issues/880)) ([7f324a2](https://github.com/verana-labs/vs-agent/commit/7f324a2ab80f4e122403060029014716a51fbf1a))
* port UI profile ([#780](https://github.com/verana-labs/vs-agent/issues/780)) ([4ddf2d5](https://github.com/verana-labs/vs-agent/commit/4ddf2d5fbc2fc8491fbd6bb86abb67836326058f))
* remove the v1 administration api and move the clients to v2 ([#733](https://github.com/verana-labs/vs-agent/issues/733)) ([1cdf49f](https://github.com/verana-labs/vs-agent/commit/1cdf49f7e84a961363fae932cb5dd4fb8d152ef8))
* send a credential offer or a presentation request on an establi… ([#776](https://github.com/verana-labs/vs-agent/issues/776)) ([598d600](https://github.com/verana-labs/vs-agent/commit/598d600b9efed200c5a031480c8f2fc7c28c4ea3))
* support VCDM 2.0 credentials  ([#690](https://github.com/verana-labs/vs-agent/issues/690)) ([a1a0e85](https://github.com/verana-labs/vs-agent/commit/a1a0e859a033f5391751b8baa1b541e35073c87d))
* terminate a connection without deleting it, and delete one without a hangup ([#870](https://github.com/verana-labs/vs-agent/issues/870)) ([a97e32a](https://github.com/verana-labs/vs-agent/commit/a97e32ab66518ef0de57e6fb91de964ac36861fc))
* **vs-agent:** add parentConnectionId and outOfBandId to the v2 connection record ([#717](https://github.com/verana-labs/vs-agent/issues/717)) ([7dac446](https://github.com/verana-labs/vs-agent/commit/7dac446a71d065e8d2749ff4d844f631cf289081))
* **vs-agent:** add protocol discovery and basic messages to the v2 didcomm api ([#696](https://github.com/verana-labs/vs-agent/issues/696)) ([83457db](https://github.com/verana-labs/vs-agent/commit/83457db2982d387bc185c63d57177d45340ea1b0))
* **vs-agent:** add standalone invitations and invitation records ([#804](https://github.com/verana-labs/vs-agent/issues/804)) ([3698c0f](https://github.com/verana-labs/vs-agent/commit/3698c0f5307176e5ddd0f99e8743fda5188f732d))
* **vs-agent:** add the chat and mrtd modules to the v2 didcomm api ([#692](https://github.com/verana-labs/vs-agent/issues/692)) ([7c65a35](https://github.com/verana-labs/vs-agent/commit/7c65a35d4cc45e3725107432c70ee4967651da50))
* **vs-agent:** add the invitations module to the v2 didcomm api ([#716](https://github.com/verana-labs/vs-agent/issues/716)) ([15c97b8](https://github.com/verana-labs/vs-agent/commit/15c97b86ee5f7a1ef4b5325dd9dbbd4219d32df0))
* **vs-agent:** add the receipts module to the v2 didcomm api ([#685](https://github.com/verana-labs/vs-agent/issues/685)) ([7c10b11](https://github.com/verana-labs/vs-agent/commit/7c10b11a7bf108e2e4b83374db4db06c88602e52))
* **vs-agent:** admin API v2 vt flows and service endpoints ([#626](https://github.com/verana-labs/vs-agent/issues/626)) ([34d7427](https://github.com/verana-labs/vs-agent/commit/34d7427fe38ff67c128b0763418ec3f17be11258))
* **vs-agent:** align the container env vars with the v4 spec ([#699](https://github.com/verana-labs/vs-agent/issues/699)) ([137f16c](https://github.com/verana-labs/vs-agent/commit/137f16c723aa30d9486d359438ac47bf48c1d8fe))
* **vs-agent:** align the vpr.notification payload with the spec ([#681](https://github.com/verana-labs/vs-agent/issues/681)) ([ae22cc2](https://github.com/verana-labs/vs-agent/commit/ae22cc21b6e8d0ae851667bd8cb05e2df15ba3fd))
* **vs-agent:** align webhook event delivery with the Events API ([#663](https://github.com/verana-labs/vs-agent/issues/663)) ([967127b](https://github.com/verana-labs/vs-agent/commit/967127b72436f8ff76fb02a5878bb5b98e45fa04))
* **vs-agent:** anchor digestJCS in admin jsonld issuance ([#586](https://github.com/verana-labs/vs-agent/issues/586)) ([4dfa8e4](https://github.com/verana-labs/vs-agent/commit/4dfa8e4a7c76fdd56c97c1318e7254e8d08f3cf8))
* **vs-agent:** bind the admin auth challenge to the agent audience ([#768](https://github.com/verana-labs/vs-agent/issues/768)) ([e5ebb6d](https://github.com/verana-labs/vs-agent/commit/e5ebb6d2e69516187f0157d1390d02af9bdd5748))
* **vs-agent:** carry the flow record in the vt.flows event ([#669](https://github.com/verana-labs/vs-agent/issues/669)) ([c102dec](https://github.com/verana-labs/vs-agent/commit/c102dec15b2eb396da76aadbaf176ae2e89a985c))
* **vs-agent:** compose ECS credential claims from ECS_CLAIMS_* and drop the self-TR example registry ([#649](https://github.com/verana-labs/vs-agent/issues/649)) ([fe0044e](https://github.com/verana-labs/vs-agent/commit/fe0044e26ca0c8e9a5ebf00f917d544da3d19176))
* **vs-agent:** derive, create and publish the public DID at startup ([#634](https://github.com/verana-labs/vs-agent/issues/634)) ([0331897](https://github.com/verana-labs/vs-agent/commit/0331897ae0a981bb6dd5b266b980d1b4a61629c7))
* **vs-agent:** drop callbackUrl and ref from createPresentationRequest ([#667](https://github.com/verana-labs/vs-agent/issues/667)) ([0ca7d1f](https://github.com/verana-labs/vs-agent/commit/0ca7d1fa27d527c84267730da21a929730aa72db))
* **vs-agent:** enforce required v4 env config ([#527](https://github.com/verana-labs/vs-agent/issues/527)) ([769d931](https://github.com/verana-labs/vs-agent/commit/769d931f208a8b60aa604f5abde7dab1731c9052))
* **vs-agent:** export the Admin API OpenAPI document to docs/api/openapi.json ([#797](https://github.com/verana-labs/vs-agent/issues/797)) ([b375aea](https://github.com/verana-labs/vs-agent/commit/b375aeab71898123d8630661b0bf9ae1132be968))
* **vs-agent:** full v4 lifecycle e2e and local demo environment ([#520](https://github.com/verana-labs/vs-agent/issues/520)) ([b6a4831](https://github.com/verana-labs/vs-agent/commit/b6a48316f8a2463d2048f7fc6a50680a69c7dfc5))
* **vs-agent:** name a parent thread on presentation requests and credential offers ([#859](https://github.com/verana-labs/vs-agent/issues/859)) ([f261604](https://github.com/verana-labs/vs-agent/commit/f2616041197865526ac60c7445d74376b02a562c))
* **vs-agent:** remove AGENT_DIDCOMM_VERSIONS ([#627](https://github.com/verana-labs/vs-agent/issues/627)) ([89e81fc](https://github.com/verana-labs/vs-agent/commit/89e81fc110c1c0aadb0b12e31f03a0cff6ee9814))
* **vs-agent:** rename self-issued org env vars to v4 names ([#567](https://github.com/verana-labs/vs-agent/issues/567)) ([ac09461](https://github.com/verana-labs/vs-agent/commit/ac09461092d16c19e0e055953cd7dcf2f32be2fe))
* **vs-agent:** report and send the parent thread of basic messages ([#867](https://github.com/verana-labs/vs-agent/issues/867)) ([8851982](https://github.com/verana-labs/vs-agent/commit/88519820dd6665b91195813ede28b40d2062e522))
* **vs-agent:** report the DIDComm endpoints on GET /v2/agent/info ([#882](https://github.com/verana-labs/vs-agent/issues/882)) ([0a306e4](https://github.com/verana-labs/vs-agent/commit/0a306e47c31db87cdf4f0162551fd06d05cc341d))
* **vs-agent:** require mnemonic and standalone trusted ECS DIDs ([#529](https://github.com/verana-labs/vs-agent/issues/529)) ([fe92358](https://github.com/verana-labs/vs-agent/commit/fe92358568e7d4041de4b88797f17dda48ee45cb))
* **vs-agent:** return the invitation object instead of an agent-built url ([#684](https://github.com/verana-labs/vs-agent/issues/684)) ([c387689](https://github.com/verana-labs/vs-agent/commit/c387689a775ea16db25fa11f0ad90a663e1560b3))
* **vs-agent:** single port admin API with trusted network classification ([#637](https://github.com/verana-labs/vs-agent/issues/637)) ([415725a](https://github.com/verana-labs/vs-agent/commit/415725a1f98d2d8271abbb2a6f0782deba0906b9))
* **vs-agent:** validateFlow records the decision and picks the submission path ([#752](https://github.com/verana-labs/vs-agent/issues/752)) ([928ee57](https://github.com/verana-labs/vs-agent/commit/928ee57c6efc2dd98cc276a4392a4d45b35894ea))
* **vt-flow:** add the flow record fields a backend needs to drive a flow ([#745](https://github.com/verana-labs/vs-agent/issues/745)) ([5ca9b4d](https://github.com/verana-labs/vs-agent/commit/5ca9b4d7420f30f70e51664ee2568db1e48c239f))
* **vt-flow:** add validator-side validation states and vt-flow.validation-refused ([#744](https://github.com/verana-labs/vs-agent/issues/744)) ([0ea40ad](https://github.com/verana-labs/vs-agent/commit/0ea40ad46f38fdeec3a67ff26a9afa596715c801))
* **vt-flow:** anchor the signed credential digest via verre ([#565](https://github.com/verana-labs/vs-agent/issues/565)) ([6f0ed05](https://github.com/verana-labs/vs-agent/commit/6f0ed0574b80ca528926a515201bdf84069464a5))
* **vt-flow:** drive onboarding from request to credential through the admin API ([#761](https://github.com/verana-labs/vs-agent/issues/761)) ([32a9390](https://github.com/verana-labs/vs-agent/commit/32a939007310ff7e0b94fd98d0eb803f34e506d5))
* **vt-flow:** handle an inbound problem-report and apply the error code state mapping ([#747](https://github.com/verana-labs/vs-agent/issues/747)) ([e99456e](https://github.com/verana-labs/vs-agent/commit/e99456e6fd57d83175c825e815d6248695cb435b))
* **vt-flow:** support onboarding without credential offer ([#625](https://github.com/verana-labs/vs-agent/issues/625)) ([711d5aa](https://github.com/verana-labs/vs-agent/commit/711d5aabd6561c370c1fb0e9f7a596c83c6ecb10))


### Bug Fixes

* admin api global error envelope and code vocabulary ([#622](https://github.com/verana-labs/vs-agent/issues/622)) ([35927bf](https://github.com/verana-labs/vs-agent/commit/35927bf7cfe71d4eb2e565998f1f1dbfbee66a60))
* **agent-sdk:** accept DIDComm v2 content types on the HTTP inbound transport ([#805](https://github.com/verana-labs/vs-agent/issues/805)) ([59585b0](https://github.com/verana-labs/vs-agent/commit/59585b000e8aa9c2579c51388ccf4d2691eb9fc5))
* **agent-sdk:** bound the VS-CONN-VS verdict cache to trusted outcomes ([#645](https://github.com/verana-labs/vs-agent/issues/645)) ([066b7e6](https://github.com/verana-labs/vs-agent/commit/066b7e66bd2ddee7917a5a904317e282b730ea2f))
* **agent-sdk:** bring a reused v1 DID document to the v2 layout at startup ([#832](https://github.com/verana-labs/vs-agent/issues/832)) ([0a023fa](https://github.com/verana-labs/vs-agent/commit/0a023fa7b801e4e962d9c8c2aee0efd8a927a6bb))
* **agent-sdk:** bump credo to 0.8.0-pr-2704-20261016160242 and fix public DID onboarding ([#803](https://github.com/verana-labs/vs-agent/issues/803)) ([3738a66](https://github.com/verana-labs/vs-agent/commit/3738a66640a0979c84312b680c7ffba27cbe936e))
* **agent-sdk:** bump credo to 0.8.0-pr-2704-20261026191309 and fix DIDComm v2 to the public DID ([#812](https://github.com/verana-labs/vs-agent/issues/812)) ([f7f36dd](https://github.com/verana-labs/vs-agent/commit/f7f36dda2b81f7b5166af608e1e07cd0a7ed73e9))
* **agent-sdk:** check schema ownership before publishing a VTJSC ([#583](https://github.com/verana-labs/vs-agent/issues/583)) ([2d7510f](https://github.com/verana-labs/vs-agent/commit/2d7510fe02b3c508c86686cd79cf81c87884acb1))
* **agent-sdk:** give each self-issued ECS credential a unique id ([#808](https://github.com/verana-labs/vs-agent/issues/808)) ([9021d7c](https://github.com/verana-labs/vs-agent/commit/9021d7c8457abb7a3f233a280f4b2e632f2dd849))
* **agent-sdk:** keep DIDComm v2 connections that peers open to the public DID ([#779](https://github.com/verana-labs/vs-agent/issues/779)) ([a1524a1](https://github.com/verana-labs/vs-agent/commit/a1524a141ef1c209c280a55a7b4f90c6c827fe09))
* **agent-sdk:** keep self-issued ECS credentials detached once a real one is stored ([#585](https://github.com/verana-labs/vs-agent/issues/585)) ([86a760b](https://github.com/verana-labs/vs-agent/commit/86a760bc8002167a3fc2df8bec5a350990b46e2a))
* **agent-sdk:** keep the ECS Badge and UserAgent credentials out of the DID Document ([#838](https://github.com/verana-labs/vs-agent/issues/838)) ([7286b42](https://github.com/verana-labs/vs-agent/commit/7286b42455e5861701af0c4eabb9bd6a5811a2a1))
* **agent-sdk:** let the ecosystem's own agent self-issue its Org/Persona credential ([#587](https://github.com/verana-labs/vs-agent/issues/587)) ([6b3c647](https://github.com/verana-labs/vs-agent/commit/6b3c647c49053d17f9622e7cea917cc013c355d5))
* **agent-sdk:** pin the e2e chain to dev.30 for the operator grant convention ([#572](https://github.com/verana-labs/vs-agent/issues/572)) ([74be218](https://github.com/verana-labs/vs-agent/commit/74be21891b5de35447c6adb91331d0d2ff617409))
* **agent-sdk:** publish a VTJSC only for the Ecosystem whose DID is agent's ([#773](https://github.com/verana-labs/vs-agent/issues/773)) ([8b4f2ba](https://github.com/verana-labs/vs-agent/commit/8b4f2babbf1d10db3f74c3b10a82954d8e5510cf))
* **agent-sdk:** recognise the Ecosystem controller by its did:web alias too ([#774](https://github.com/verana-labs/vs-agent/issues/774)) ([62c81b0](https://github.com/verana-labs/vs-agent/commit/62c81b03cc33454f23268e5a9bdc888bd6b55edc))
* **agent-sdk:** resolve the VTJSC of the Ecosystem unless the agent is the Ecosystem ([#772](https://github.com/verana-labs/vs-agent/issues/772)) ([9ddb67c](https://github.com/verana-labs/vs-agent/commit/9ddb67cbaea8040772d03a25275915ded7e3dd76))
* **agent-sdk:** retry the broadcast on a transport failure and resume failed pre-flight transactions ([#845](https://github.com/verana-labs/vs-agent/issues/845)) ([77632ec](https://github.com/verana-labs/vs-agent/commit/77632ec257ecb4a4558086983138e2c418feef1f))
* **agent-sdk:** retry the pre-flight reads on a transport failure and send a renewal that waited for the credential ([#836](https://github.com/verana-labs/vs-agent/issues/836)) ([f7f1cfd](https://github.com/verana-labs/vs-agent/commit/f7f1cfdd6e91724345c1dcb14e443c79fc45b031))
* **agent-sdk:** self-issue an ECS credential for every ISSUER entry ([#703](https://github.com/verana-labs/vs-agent/issues/703)) ([1fb6675](https://github.com/verana-labs/vs-agent/commit/1fb66757ba8d257040548c3d1ad2a06ad2bd2b82))
* **agent-sdk:** send subscribe before draining indexer catch-up ([#575](https://github.com/verana-labs/vs-agent/issues/575)) ([2d3b3ba](https://github.com/verana-labs/vs-agent/commit/2d3b3ba33b488e9a6e9c1561184e3f8f6b82383e))
* **agent-sdk:** send the renewal onboarding request from a flow left in CRED_OFFERED ([#846](https://github.com/verana-labs/vs-agent/issues/846)) ([80991b5](https://github.com/verana-labs/vs-agent/commit/80991b53a4465070d9689193990b36642b1a80f5))
* **agent-sdk:** sign on cosmos-sdk 0.54 and read validUntil from the schema ([#792](https://github.com/verana-labs/vs-agent/issues/792)) ([ee6417b](https://github.com/verana-labs/vs-agent/commit/ee6417bac5c7fba2fb326b2eb69df1a033e87065))
* **agent-sdk:** spec-compliant ECS publication and VTJSC digestSRI ([#523](https://github.com/verana-labs/vs-agent/issues/523)) ([f116333](https://github.com/verana-labs/vs-agent/commit/f1163333dcba5fce03180bc88432a10a64b68242))
* bump resolve-version in CI ([3a2b952](https://github.com/verana-labs/vs-agent/commit/3a2b9528fedfe57fbbc975c775753ccd7b1eccac))
* calculate digest over plain JSON object ([#590](https://github.com/verana-labs/vs-agent/issues/590)) ([c798f55](https://github.com/verana-labs/vs-agent/commit/c798f55562b28f5f1868dc342d415ab7c3c90512))
* **chart:** indent the resources of the demo chatbot backend ([#827](https://github.com/verana-labs/vs-agent/issues/827)) ([2d5d42d](https://github.com/verana-labs/vs-agent/commit/2d5d42d96e8db36329f9aab4c06abcda9cb34c3e))
* **chatbot:** keep the call after peer-left and report "Call failed" … ([#863](https://github.com/verana-labs/vs-agent/issues/863)) ([3e8ba60](https://github.com/verana-labs/vs-agent/commit/3e8ba6041e94a53d876ffb25862698f97b09fc0d))
* **chatbot:** open a new revocation registry on each start ([#861](https://github.com/verana-labs/vs-agent/issues/861)) ([079fa08](https://github.com/verana-labs/vs-agent/commit/079fa08d09a60f92e4b71ea456bff75377f7367e))
* consume auth nonces once, gate VSOA signing on the entry, close two vt-flow races ([#790](https://github.com/verana-labs/vs-agent/issues/790)) ([5809223](https://github.com/verana-labs/vs-agent/commit/580922328a31576a6d4fed88c340bec6ef8353f3))
* ECS credential anchoring, cross-Corporation issuers, and four fixes found on devnet ([#589](https://github.com/verana-labs/vs-agent/issues/589)) ([dba0af9](https://github.com/verana-labs/vs-agent/commit/dba0af99c48d93789c5c2f71d98d93a94bb7b540))
* implicit invitation DID Exchange request processing ([#767](https://github.com/verana-labs/vs-agent/issues/767)) ([3f79423](https://github.com/verana-labs/vs-agent/commit/3f79423daadb4a97c648f03df929101093eb132b))
* listConnections cannot filter by didcommVersion v1 ([#642](https://github.com/verana-labs/vs-agent/issues/642)) ([1e99ff2](https://github.com/verana-labs/vs-agent/commit/1e99ff2bb6e3858a3c4e5d240ec9959b6e279cc5))
* **openid4vc:** map the configured verifier key on the did record so did-signed requests find it ([#820](https://github.com/verana-labs/vs-agent/issues/820)) ([5b79471](https://github.com/verana-labs/vs-agent/commit/5b7947117a5ce17b321bf7a8213bdece438b4b6b))
* **openid4vc:** sign presentation exchange requests with an x509_san_dns client id ([#791](https://github.com/verana-labs/vs-agent/issues/791)) ([c42e8f0](https://github.com/verana-labs/vs-agent/commit/c42e8f051078ac9c1d0054f2922078ef92fa9c99))
* pay TriggerResolver through the Corporation fee grant ([#770](https://github.com/verana-labs/vs-agent/issues/770)) ([52f201f](https://github.com/verana-labs/vs-agent/commit/52f201f5da00a1ef23d18b38e5962eae4858c7d1))
* **plugin-mrtd:** accept a parent thread on the MRZ request ([#879](https://github.com/verana-labs/vs-agent/issues/879)) ([7f53560](https://github.com/verana-labs/vs-agent/commit/7f53560ff499a21d051e375ef5f1cbb59602d278))
* **plugin-mrtd:** report the parent thread of a problem report ([#881](https://github.com/verana-labs/vs-agent/issues/881)) ([5ecddfa](https://github.com/verana-labs/vs-agent/commit/5ecddfa8d567fd4e4fcc10144f2d8d55b451d04c))
* **plugin-mrtd:** request-emrtd names the MRZ exchange as its parent thread ([#844](https://github.com/verana-labs/vs-agent/issues/844)) ([0c05914](https://github.com/verana-labs/vs-agent/commit/0c059142a767e8ee6b04441f7efbcbb0e8e07f6f))
* precompute SRI of default content ([#584](https://github.com/verana-labs/vs-agent/issues/584)) ([aa48f8a](https://github.com/verana-labs/vs-agent/commit/aa48f8a44ced01db11f155b26c3b289c927e57d0))
* prevent duplicated connections by using publicDid tag ([#618](https://github.com/verana-labs/vs-agent/issues/618)) ([50918d0](https://github.com/verana-labs/vs-agent/commit/50918d02594a7e0bf0da15c21d0277a7f147314c))
* rebuild the self-issued ECS credential when the stored one no longer matches the DID Document ([#638](https://github.com/verana-labs/vs-agent/issues/638)) ([e7b22b2](https://github.com/verana-labs/vs-agent/commit/e7b22b2ece2212d23dc09bebdcf372ed30aeaadb))
* refuse Direct Issuance of a schema that is not PERMISSIONLESS ([#851](https://github.com/verana-labs/vs-agent/issues/851)) ([7c3e5a6](https://github.com/verana-labs/vs-agent/commit/7c3e5a6f547dab9fd4f2ebb31586bdde5fa8c7cc))
* remove the internal SDK events that no code listens to, and their model classes ([#876](https://github.com/verana-labs/vs-agent/issues/876)) ([db66be9](https://github.com/verana-labs/vs-agent/commit/db66be99dbe06080a5fc4991a64d6a6e14be4b5b))
* replace the 2060.io DIDComm extension modules by the new credo-ts ones ([#809](https://github.com/verana-labs/vs-agent/issues/809)) ([20672a4](https://github.com/verana-labs/vs-agent/commit/20672a4c7fdeecffa69a62c0c92c5cde37e4074b))
* report a connection that the peer hung up on the Events API ([#872](https://github.com/verana-labs/vs-agent/issues/872)) ([dac919a](https://github.com/verana-labs/vs-agent/commit/dac919ad92d0bbf0aa8f2a6e54d037789d856b1f))
* report the parent thread of received media, and name it parentThreadId on the share ([#874](https://github.com/verana-labs/vs-agent/issues/874)) ([ac371fe](https://github.com/verana-labs/vs-agent/commit/ac371fe3c2843d89999f89260d663955569b8a2c))
* require a VERIFIED trust outcome in the VS-CONN-VS gate ([#596](https://github.com/verana-labs/vs-agent/issues/596)) ([ce162ec](https://github.com/verana-labs/vs-agent/commit/ce162ec13ab17c5e1e2b5f9ec3279990c1f43b6a))
* resolve VPR schema references on any chain ([#595](https://github.com/verana-labs/vs-agent/issues/595)) ([ba1aa92](https://github.com/verana-labs/vs-agent/commit/ba1aa9294239b5962fe2203700a7b34d6b93084f))
* self-tr integrity data calculation ([#593](https://github.com/verana-labs/vs-agent/issues/593)) ([cdb5d46](https://github.com/verana-labs/vs-agent/commit/cdb5d4698e22d3627ddb5d2ff13adadd154964ca))
* send TriggerResolver only for a HOLDER entry that authorizes it ([#771](https://github.com/verana-labs/vs-agent/issues/771)) ([63b3f28](https://github.com/verana-labs/vs-agent/commit/63b3f287583f9115de3d49236894bbb4939765f3))
* serve the list filters of didcomm presentations and credential exchanges ([#778](https://github.com/verana-labs/vs-agent/issues/778)) ([fc89d16](https://github.com/verana-labs/vs-agent/commit/fc89d1662150fedde35fcbf76d7f62f8a2187c8c))
* stop the Askar scan memory leak and the duplicate AnonCreds schema records ([#884](https://github.com/verana-labs/vs-agent/issues/884)) ([12b70b8](https://github.com/verana-labs/vs-agent/commit/12b70b8317a062d97a6c8f63935795fe80331115))
* store digest of ECS credentials (self issuing case)  ([#588](https://github.com/verana-labs/vs-agent/issues/588)) ([4cd617e](https://github.com/verana-labs/vs-agent/commit/4cd617e7e2cd64205d84cd14edceb08ccc1bf828))
* use onboarding process for delegated mode ([#628](https://github.com/verana-labs/vs-agent/issues/628)) ([6ad0a2c](https://github.com/verana-labs/vs-agent/commit/6ad0a2cad825e8f06c3d7f85e02081491d71ae24))
* verre upgrade ([#789](https://github.com/verana-labs/vs-agent/issues/789)) ([beea35b](https://github.com/verana-labs/vs-agent/commit/beea35b869a6e8e311c27d5e63ef72fad3c4f6a9))
* **vs-agent:** align ECS test mocks and self-tr docs with v4 ([#566](https://github.com/verana-labs/vs-agent/issues/566)) ([f9313ab](https://github.com/verana-labs/vs-agent/commit/f9313ab347a2177a0942bf7cd3ecc42c0ccb3681))
* **vs-agent:** forward discover-features disclosures to the events webhook ([#856](https://github.com/verana-labs/vs-agent/issues/856)) ([119f856](https://github.com/verana-labs/vs-agent/commit/119f85629d0b9dd1c880d6a1f2d1a4b0b7eebfdb))
* **vs-agent:** include the chat and MRTD plugins in the OpenAPI export ([#850](https://github.com/verana-labs/vs-agent/issues/850)) ([43fe1db](https://github.com/verana-labs/vs-agent/commit/43fe1dba77c4784ca19a01e0deaf530f1674f5aa))
* **vs-agent:** make the gas price configurable with VERANA_GAS_PRICE ([#784](https://github.com/verana-labs/vs-agent/issues/784)) ([40c32d4](https://github.com/verana-labs/vs-agent/commit/40c32d47936d5f5224ffa16d3f0d841d3413da52))
* **vs-agent:** read discovery.json from the app directory of the image ([#855](https://github.com/verana-labs/vs-agent/issues/855)) ([bed3e5c](https://github.com/verana-labs/vs-agent/commit/bed3e5cb4ad1d6a49616323fc259929ff623256a))
* **vs-agent:** report the DIDComm message id of basic messages (regression of [#663](https://github.com/verana-labs/vs-agent/issues/663)) ([#857](https://github.com/verana-labs/vs-agent/issues/857)) ([e5d3385](https://github.com/verana-labs/vs-agent/commit/e5d338545e85df9a7935ddeb16da9dd2d0c2325a))
* **vs-agent:** warn about the 1.x variables that 2.0 no longer reads ([#873](https://github.com/verana-labs/vs-agent/issues/873)) ([f5d66d2](https://github.com/verana-labs/vs-agent/commit/f5d66d2ffdc641f92ba12d0a1bde3de87ce32766))
* **vt-flow:** keep a retried issuance-request on its applicant flow ([#864](https://github.com/verana-labs/vs-agent/issues/864)) ([87fbb1f](https://github.com/verana-labs/vs-agent/commit/87fbb1fd82c790e555fb44fb85b221d36a7d14d5))
* **vt-flow:** repair an issuance left in CRED_OFFERED without a second charge ([#847](https://github.com/verana-labs/vs-agent/issues/847)) ([ab0997a](https://github.com/verana-labs/vs-agent/commit/ab0997a567aa4b55ebd7f889cbd36ca5b3062b02))
* **vt-flow:** resend the onboarding request on reconnection ([#729](https://github.com/verana-labs/vs-agent/issues/729)) ([f5ab993](https://github.com/verana-labs/vs-agent/commit/f5ab993a6d1ac615c1003f4fd94eb0a22aafd9e7))
* **vt-flow:** resolve the peer of a rotated connection through its anchor DID ([#727](https://github.com/verana-labs/vs-agent/issues/727)) ([2111fcb](https://github.com/verana-labs/vs-agent/commit/2111fcbf6643c0d47436da57b540afcfa66ef746))
* **vt-flow:** take claims from a resent request only before validation ([#799](https://github.com/verana-labs/vs-agent/issues/799)) ([29f1958](https://github.com/verana-labs/vs-agent/commit/29f195869d8f9260d7c5d8abad2cf4fd9674dbf3))
* **vt-flow:** validate schema before issuing credential ([#592](https://github.com/verana-labs/vs-agent/issues/592)) ([347d501](https://github.com/verana-labs/vs-agent/commit/347d5011f01356a21130dd0ee0598902bf30ea35))
* wait for DID Document availability on delegated mode ([#591](https://github.com/verana-labs/vs-agent/issues/591)) ([5b2b2b5](https://github.com/verana-labs/vs-agent/commit/5b2b2b554ac498f164dd848ef30d18a840c54dc1))
* wait for the indexer subscribed acknowledgement before the catch-up ([#594](https://github.com/verana-labs/vs-agent/issues/594)) ([e00c8aa](https://github.com/verana-labs/vs-agent/commit/e00c8aa832a855a3dad5b36806cc39e3436d93ae))
* withdraw the self-issued ECS credential when its ISSUER participant is revoked ([#632](https://github.com/verana-labs/vs-agent/issues/632)) ([b53bf99](https://github.com/verana-labs/vs-agent/commit/b53bf99eb66dbb799890446dfdd31d96c161c5c0))
* withdraw VTJSCs of ecosystems the agent no longer controls ([#633](https://github.com/verana-labs/vs-agent/issues/633)) ([f0cd6c9](https://github.com/verana-labs/vs-agent/commit/f0cd6c9eb90b9b30cca2c91a218f75d957550257))


### Code Refactoring

* remove legacy Indy formats, Connections handshake and expired migrations ([#726](https://github.com/verana-labs/vs-agent/issues/726)) ([8ca4851](https://github.com/verana-labs/vs-agent/commit/8ca48510a1e4026db580b460c7bba4d017bdeacf))
* **vs-agent:** read VPR state through the indexer, not the ledger RPC ([#686](https://github.com/verana-labs/vs-agent/issues/686)) ([3ed7be1](https://github.com/verana-labs/vs-agent/commit/3ed7be14c3236f5e78a3ee0b05307c4f2b0c8e97))

## [1.12.0](https://github.com/verana-labs/vs-agent/compare/v1.11.0...v1.12.0) (2026-07-26)


### Features

* **agent-sdk:** applicant-side on-chain operations ([#492](https://github.com/verana-labs/vs-agent/issues/492)) ([610bac5](https://github.com/verana-labs/vs-agent/commit/610bac53009a79d018400eef994d94bd9650133b))
* **agent-sdk:** authorization notifications and cache ([#495](https://github.com/verana-labs/vs-agent/issues/495)) ([2a4aeb7](https://github.com/verana-labs/vs-agent/commit/2a4aeb7659f1ee1751c7873c2ec861e5c40844b2))
* **agent-sdk:** complete indexer notification default handlers ([#493](https://github.com/verana-labs/vs-agent/issues/493)) ([7a0243a](https://github.com/verana-labs/vs-agent/commit/7a0243a13b4cc6f1f86884383ca18e67f37b9695))
* **agent-sdk:** direct issuance validator side ([#510](https://github.com/verana-labs/vs-agent/issues/510)) ([f13a359](https://github.com/verana-labs/vs-agent/commit/f13a3591fada7335b288e30294c6386ba24d6dc0))
* **agent-sdk:** harden indexer subscription ([#482](https://github.com/verana-labs/vs-agent/issues/482)) ([cc29bc7](https://github.com/verana-labs/vs-agent/commit/cc29bc73919af9de9ff353f103704e3f3afd7bbf))
* **agent-sdk:** serve tails by content hash, drop in-memory index ([#462](https://github.com/verana-labs/vs-agent/issues/462)) ([645ede0](https://github.com/verana-labs/vs-agent/commit/645ede0897b85b441503867dd3f507104c8ed02f))
* applicant credential verification and acceptance ([#490](https://github.com/verana-labs/vs-agent/issues/490)) ([046c185](https://github.com/verana-labs/vs-agent/commit/046c185249bf7ca43b4cf476462dad97b2ecf181))
* **chart:** configurable redis image, maxmemory and extra args ([#514](https://github.com/verana-labs/vs-agent/issues/514)) ([b714471](https://github.com/verana-labs/vs-agent/commit/b714471e852533d78ec5d8672a00b19c6a6714c8))
* check verifiable service requirements prior to accept vt flows ([#479](https://github.com/verana-labs/vs-agent/issues/479)) ([4347f91](https://github.com/verana-labs/vs-agent/commit/4347f91899a671548dda10364364a87960fa781e))
* create vt flow events ([#448](https://github.com/verana-labs/vs-agent/issues/448)) ([a91e2ea](https://github.com/verana-labs/vs-agent/commit/a91e2ea31ef25d7cf592711b97557741ba58a52d))
* decouple webhook event delivery from sdk ([#447](https://github.com/verana-labs/vs-agent/issues/447)) ([703a196](https://github.com/verana-labs/vs-agent/commit/703a196d40ed52089037ec30c5436c49b8ca7db0))
* Developer overridable handler extension points ([#486](https://github.com/verana-labs/vs-agent/issues/486)) ([739092a](https://github.com/verana-labs/vs-agent/commit/739092a4fc1a456d04912b74f70d5b23d7bd82a1))
* **vs-agent-ui:** restyle dashboard to the Verana Protocol Grid design ([#494](https://github.com/verana-labs/vs-agent/issues/494)) ([f4793d4](https://github.com/verana-labs/vs-agent/commit/f4793d4be8262b1599de2f6d05c0aa68b8ae06d9))
* **vs-agent:** add and validate v4 config and env surface ([#484](https://github.com/verana-labs/vs-agent/issues/484)) ([5d8c836](https://github.com/verana-labs/vs-agent/commit/5d8c836cb3713bc422cf4f1d99fa1efcfde4e2b7))
* **vs-agent:** add revocation-registry kebab-case route alias ([#480](https://github.com/verana-labs/vs-agent/issues/480)) ([97cc075](https://github.com/verana-labs/vs-agent/commit/97cc075f22955b931c8ba573545afd8d5c65bb0f))
* **vs-agent:** corporation-scoped admin API auth (ADR-036) ([#500](https://github.com/verana-labs/vs-agent/issues/500)) ([a56bc20](https://github.com/verana-labs/vs-agent/commit/a56bc20a47368ff1c7976b7924db05cd3b4d4707))
* **vs-agent:** ECS credential bootstrap for standalone and delegated modes ([#496](https://github.com/verana-labs/vs-agent/issues/496)) ([a40e7db](https://github.com/verana-labs/vs-agent/commit/a40e7dbbb620fbd7fed9c38e5cb33df263b294a5))
* **vs-agent:** flow management admin routes ([#498](https://github.com/verana-labs/vs-agent/issues/498)) ([19d6ee2](https://github.com/verana-labs/vs-agent/commit/19d6ee29b55fce37953debadabba468b26e9ada1))
* **vs-agent:** NRP flag for IdentityProofRequestMessage ([#460](https://github.com/verana-labs/vs-agent/issues/460)) ([e3389a6](https://github.com/verana-labs/vs-agent/commit/e3389a60f04df93d54c37788fa6bfdc8ac761e6d))
* **vs-agent:** publish VsAgentAdminAPI DID Document service entry ([#478](https://github.com/verana-labs/vs-agent/issues/478)) ([9526c53](https://github.com/verana-labs/vs-agent/commit/9526c5300ccb1e688d849abf19adaa977d5c8a0b))
* **vs-agent:** service endpoint management admin API and trigger resolver ([#468](https://github.com/verana-labs/vs-agent/issues/468)) ([e6df3a2](https://github.com/verana-labs/vs-agent/commit/e6df3a2acbba02602f80e8597359b8321064fa1a))
* **vt-flow:** align with onboarding-process spec and remove legacy one ([#457](https://github.com/verana-labs/vs-agent/issues/457)) ([a247fd0](https://github.com/verana-labs/vs-agent/commit/a247fd04db28198bdd153dbd7181848ce00744a4))
* **vt-flow:** onboarding-process flow + v4 participant/ecosystem migration ([#430](https://github.com/verana-labs/vs-agent/issues/430)) ([cac9a79](https://github.com/verana-labs/vs-agent/commit/cac9a79ca2e92e63572cf32ad404a84ec3327dd0))


### Bug Fixes

* **agent-sdk:** migrate did:webvh logs rejected by didwebvh-ts 2.8.0 ([#489](https://github.com/verana-labs/vs-agent/issues/489)) ([582275d](https://github.com/verana-labs/vs-agent/commit/582275d125636d317b288f5016efb26c6cdfc90e))
* **agent-sdk:** store tails files in a durable configurable directory ([#459](https://github.com/verana-labs/vs-agent/issues/459)) ([47808b0](https://github.com/verana-labs/vs-agent/commit/47808b0a5fc8d5177f9624a03e20870c17041814))
* **chart:** mount redis data volume at /data so persistence works ([#515](https://github.com/verana-labs/vs-agent/issues/515)) ([5fd15cf](https://github.com/verana-labs/vs-agent/commit/5fd15cf5a76dbeee11ab734d25020a2ec001e570))
* deploy only two vs-agent flavours ([#512](https://github.com/verana-labs/vs-agent/issues/512)) ([fc788e5](https://github.com/verana-labs/vs-agent/commit/fc788e57a41cc11d14d140101af7b04d8b1dadc9))
* **examples:** build vt-flow before sdk in docker images ([#463](https://github.com/verana-labs/vs-agent/issues/463)) ([eb86d81](https://github.com/verana-labs/vs-agent/commit/eb86d818a6cc5e9114109275f7a61c36ab4517ef))
* log levels from env vars not taken into account ([#517](https://github.com/verana-labs/vs-agent/issues/517)) ([ddba7e3](https://github.com/verana-labs/vs-agent/commit/ddba7e35d18691b6e9c2f1aa32549a34c55b7f92))
* repair webvh keys missing on migration ([#511](https://github.com/verana-labs/vs-agent/issues/511)) ([823c22f](https://github.com/verana-labs/vs-agent/commit/823c22f216dea2599f827f31266ae64c97cce17d))
* v4 conformance details for VTJSC naming, managed mutations, and applicant roles ([#507](https://github.com/verana-labs/vs-agent/issues/507)) ([387d8ab](https://github.com/verana-labs/vs-agent/commit/387d8ab2e02c83eca84bf5f0a93bba403c6f9636))
* validator-side issuance and agent startup bugs ([#501](https://github.com/verana-labs/vs-agent/issues/501)) ([9316205](https://github.com/verana-labs/vs-agent/commit/9316205f4aac875cbe5b494b7ebb6c548f6b476f))
* vs-agent docker image build ([#461](https://github.com/verana-labs/vs-agent/issues/461)) ([1dbcf22](https://github.com/verana-labs/vs-agent/commit/1dbcf223f4f98ebe731f909a292c582203512302))
* **vt-flow:** credential cleanup on revocation and cancel-aware flow reconciliation ([#506](https://github.com/verana-labs/vs-agent/issues/506)) ([391299f](https://github.com/verana-labs/vs-agent/commit/391299f46e2a4a4d3eec2106434997ab1a0f5610))

## [1.11.0](https://github.com/verana-labs/vs-agent/compare/v1.10.1...v1.11.0) (2026-05-25)


### Features

* **agent:** add DIDComm v2 support ([#431](https://github.com/verana-labs/vs-agent/issues/431)) ([e2f039b](https://github.com/verana-labs/vs-agent/commit/e2f039bbf1c63656864aa9ef386a51acbf2647fd))
* **agent:** listen to DidCommConnectionDidRotated event so that we can listen to termination status of didcomm v2 connection ([#446](https://github.com/verana-labs/vs-agent/issues/446)) ([3b2d42e](https://github.com/verana-labs/vs-agent/commit/3b2d42e429d9f622886c21d3081e7a975e04bb73))
* better filtering in getAllConnections API ([#444](https://github.com/verana-labs/vs-agent/issues/444)) ([529d2df](https://github.com/verana-labs/vs-agent/commit/529d2dfbca87f9654ea6125a8b56bbb16dfe0061))
* include cosmos sdk to list registries ([#397](https://github.com/verana-labs/vs-agent/issues/397)) ([94f45f3](https://github.com/verana-labs/vs-agent/commit/94f45f3ff6743b80efa3606bde0f02dae89db76e))
* indexer notification handlers ([#422](https://github.com/verana-labs/vs-agent/issues/422)) ([ad5c082](https://github.com/verana-labs/vs-agent/commit/ad5c08204c538193e245c85806097e59bbd8e55a))
* split docker image to one based on plugins ([#410](https://github.com/verana-labs/vs-agent/issues/410)) ([e32ee02](https://github.com/verana-labs/vs-agent/commit/e32ee02c8bb2617cf55d80c18ebbfd23e66a2f9e))
* support reactions module ([#399](https://github.com/verana-labs/vs-agent/issues/399)) ([9079eb2](https://github.com/verana-labs/vs-agent/commit/9079eb2eef7f375e11870d048c6e7d3814b8bf5a))
* use verana indexer websocket ([#401](https://github.com/verana-labs/vs-agent/issues/401)) ([429370d](https://github.com/verana-labs/vs-agent/commit/429370dfa16c4de897e25bf1f598ef6469f5cab1))
* vs agent sdk and plug-ins ([#383](https://github.com/verana-labs/vs-agent/issues/383)) ([d818ad9](https://github.com/verana-labs/vs-agent/commit/d818ad9817b5b4cbe9c92d55612c7efa930f81e9))
* **vs-agent:** proof non-revocation support ([#445](https://github.com/verana-labs/vs-agent/issues/445)) ([e4f6e92](https://github.com/verana-labs/vs-agent/commit/e4f6e92a4c17e7163a7b6d49fac750384c0e05a6))
* **vt-flow:** add Credo-TS superprotocol module ([#411](https://github.com/verana-labs/vs-agent/issues/411)) ([d045633](https://github.com/verana-labs/vs-agent/commit/d0456331b8787285787c1e9e7f260a5d84e0e49f))
* VTJSC management from VPR events ([#423](https://github.com/verana-labs/vs-agent/issues/423)) ([03868a2](https://github.com/verana-labs/vs-agent/commit/03868a27c829bf96a33e28ebf90ff2d1f412b115))


### Bug Fixes

* create findKmsKeyIdForFingerprint for search kmsKeyId ([#443](https://github.com/verana-labs/vs-agent/issues/443)) ([50efeac](https://github.com/verana-labs/vs-agent/commit/50efeac955ba8e3746d49904cd9f2688fcbf4f4a))
* did:webvh log hashes ([#437](https://github.com/verana-labs/vs-agent/issues/437)) ([069b980](https://github.com/verana-labs/vs-agent/commit/069b9807d6be716e6a877d4b6200d1bdbf063ed0))
* docker images ([#409](https://github.com/verana-labs/vs-agent/issues/409)) ([a463ffb](https://github.com/verana-labs/vs-agent/commit/a463ffb9aafa7228b8c7257513b5954554e11d4c))
* **docker:** include packages/vt-flow in all build stages ([#421](https://github.com/verana-labs/vs-agent/issues/421)) ([ab00f0d](https://github.com/verana-labs/vs-agent/commit/ab00f0d9e07f7586914a848fec7b64126894379b))
* examples dockerfile ([e2d0cbd](https://github.com/verana-labs/vs-agent/commit/e2d0cbd2fc852208dbdb768f739ec7d4f76a0633))
* remove mrtd auto-enable logic and add plugin load warnings ([#413](https://github.com/verana-labs/vs-agent/issues/413)) ([43a5d62](https://github.com/verana-labs/vs-agent/commit/43a5d624aefdedcc3f5d20c42abcf523bb2d417c))
* remove revocation registry on Delete credential types ([#415](https://github.com/verana-labs/vs-agent/issues/415)) ([9f6463e](https://github.com/verana-labs/vs-agent/commit/9f6463e14d74d081cbcb730bec2f5503e798e578))
* solve problem creating credential types with the same schema ([#414](https://github.com/verana-labs/vs-agent/issues/414)) ([b9ae09d](https://github.com/verana-labs/vs-agent/commit/b9ae09d0487f7703857bfa7dbe1d1e090109c005))
* support DIDComm V1 only by default ([#441](https://github.com/verana-labs/vs-agent/issues/441)) ([4695b08](https://github.com/verana-labs/vs-agent/commit/4695b0891eed768c032175c9fc06382d657c8345))
* update Credential Revocation swagger ([#416](https://github.com/verana-labs/vs-agent/issues/416)) ([41d0040](https://github.com/verana-labs/vs-agent/commit/41d0040f3889b73a592d71272d649b35f3145291))
* update DID Document keys in did:web ([#418](https://github.com/verana-labs/vs-agent/issues/418)) ([a12904c](https://github.com/verana-labs/vs-agent/commit/a12904cf30124ef1d21344d9e31a57f61bb34544))
* update getShortUrl to use v1 and v2 invitations ([#438](https://github.com/verana-labs/vs-agent/issues/438)) ([39caf3b](https://github.com/verana-labs/vs-agent/commit/39caf3ba348dfda73d1f77ccc63d33a9239744ed))

## [1.10.1](https://github.com/verana-labs/vs-agent/compare/v1.10.0...v1.10.1) (2026-04-10)


### Bug Fixes

* use related json schema presentation request ([#394](https://github.com/verana-labs/vs-agent/issues/394)) ([31caa43](https://github.com/verana-labs/vs-agent/commit/31caa4386b0cbaa2f3d3325713af9058528f68f2))

## [1.10.0](https://github.com/verana-labs/vs-agent/compare/v1.9.2...v1.10.0) (2026-04-09)


### Features

* add endpoint for receiving didcomm invitations ([#391](https://github.com/verana-labs/vs-agent/issues/391)) ([7ee7531](https://github.com/verana-labs/vs-agent/commit/7ee75317af3307f91eab1012afa1cfa079b168c1))
* create anoncreds schema when creating json schema credential ([#382](https://github.com/verana-labs/vs-agent/issues/382)) ([27b1bee](https://github.com/verana-labs/vs-agent/commit/27b1bee1791aaf924ed14f9f4dedfbff1d5624be))
* support anoncreds revocable credentials in credential offers and revocation ([#387](https://github.com/verana-labs/vs-agent/issues/387)) ([8362f14](https://github.com/verana-labs/vs-agent/commit/8362f14d9202d4c227b63225e368cb3061f85f8d))


### Bug Fixes

* include support to not send optional attributes ([#388](https://github.com/verana-labs/vs-agent/issues/388)) ([6ae1024](https://github.com/verana-labs/vs-agent/commit/6ae102419d2a2c1a883f24541e73dc62a24c31bd))
* solve deployment to npm bug present ([#389](https://github.com/verana-labs/vs-agent/issues/389)) ([4e92c5b](https://github.com/verana-labs/vs-agent/commit/4e92c5ba24b855976bb7f849a642a82714c6f513))
* use a fix node version for deployment ([#392](https://github.com/verana-labs/vs-agent/issues/392)) ([2686b4b](https://github.com/verana-labs/vs-agent/commit/2686b4bbde2b831a6ad72e32f1d2799b0f158ce2))

## [1.9.2](https://github.com/verana-labs/vs-agent/compare/v1.9.1...v1.9.2) (2026-03-25)


### Bug Fixes

* vs agent main page add verana icon ([#378](https://github.com/verana-labs/vs-agent/issues/378)) ([e9eb4c1](https://github.com/verana-labs/vs-agent/commit/e9eb4c12c636254129b3aae7d7ebee716e0904a6))

## [1.9.1](https://github.com/verana-labs/vs-agent/compare/v1.9.0...v1.9.1) (2026-03-23)


### Bug Fixes

* **bug:** replace credential references ([#375](https://github.com/verana-labs/vs-agent/issues/375)) ([8901d89](https://github.com/verana-labs/vs-agent/commit/8901d891250898ebfb009ee7f98d94be9f21e0e1))

## [1.9.0](https://github.com/verana-labs/vs-agent/compare/v1.8.1...v1.9.0) (2026-03-20)


### Features

* **charts:** add agentSecret support for sensitive env vars ([#366](https://github.com/verana-labs/vs-agent/issues/366)) ([2b8f3ef](https://github.com/verana-labs/vs-agent/commit/2b8f3ef9f58536e78b4a33ee10edfb50d4f4e8e1))
* default web page provide a vs agent default web ([#372](https://github.com/verana-labs/vs-agent/issues/372)) ([d11ed77](https://github.com/verana-labs/vs-agent/commit/d11ed7724ff23b56356ef654e17fa3f6688d8b8c))
* reduce examples image sizes ([#365](https://github.com/verana-labs/vs-agent/issues/365)) ([13ab858](https://github.com/verana-labs/vs-agent/commit/13ab85821841ace2b1c308b699274e7eca36348b))
* relax action menu state checking ([#362](https://github.com/verana-labs/vs-agent/issues/362)) ([94eaf8b](https://github.com/verana-labs/vs-agent/commit/94eaf8bc9b52659a4c3c623ce3a6cd574ec1156e))
* show vs-agent version in agent info endpoint ([#373](https://github.com/verana-labs/vs-agent/issues/373)) ([bfb76d3](https://github.com/verana-labs/vs-agent/commit/bfb76d326b3d58f9e51969552d5c07d8f8c8179e))


### Bug Fixes

* add body size limit to admin API ([#370](https://github.com/verana-labs/vs-agent/issues/370)) ([5beb866](https://github.com/verana-labs/vs-agent/commit/5beb86676d2da4605a0e63dbb06e68d2a67c8d91))
* bug using the same json schema credential ([#374](https://github.com/verana-labs/vs-agent/issues/374)) ([ea78183](https://github.com/verana-labs/vs-agent/commit/ea78183506385bd7d365b1c781f5fda69ed6069e))
* chart indent for resources ([#357](https://github.com/verana-labs/vs-agent/issues/357)) ([a5ae9ed](https://github.com/verana-labs/vs-agent/commit/a5ae9ed1b320e808a6e0c4a32708df8386d14524))
* **charts:** simplify helm deployment logic ([#369](https://github.com/verana-labs/vs-agent/issues/369)) ([7338da3](https://github.com/verana-labs/vs-agent/commit/7338da36c9efa424430c0078323c426d314535d9))
* improvement jsc validations ([#359](https://github.com/verana-labs/vs-agent/issues/359)) ([64978fd](https://github.com/verana-labs/vs-agent/commit/64978fdeeaa796b06985cd5fcc7d6a086ae82b87))
* reduce vs-agent docker image size ([#368](https://github.com/verana-labs/vs-agent/issues/368)) ([99d503e](https://github.com/verana-labs/vs-agent/commit/99d503e64429e2846229a8f56a340caaa564e868))
* solve problem over convertShortDate ([#360](https://github.com/verana-labs/vs-agent/issues/360)) ([021c1f3](https://github.com/verana-labs/vs-agent/commit/021c1f338323c96d4f2ef15637af768c7e2eb410))
* some more optimizations on vs-agent image size ([#371](https://github.com/verana-labs/vs-agent/issues/371)) ([1b0493f](https://github.com/verana-labs/vs-agent/commit/1b0493f447061a1aaa402c355140c71d2692b4d3))
* speed-up docker image startup ([#363](https://github.com/verana-labs/vs-agent/issues/363)) ([7966b12](https://github.com/verana-labs/vs-agent/commit/7966b127c98fa715707aa7e8a68bd417b878bce0))
* speed-up nest module loading ([#364](https://github.com/verana-labs/vs-agent/issues/364)) ([ef9561e](https://github.com/verana-labs/vs-agent/commit/ef9561ec9af174cb96cf032cd6c78e48a038edfa))
* vs-agent image (missing commit from [#371](https://github.com/verana-labs/vs-agent/issues/371)) ([de7f073](https://github.com/verana-labs/vs-agent/commit/de7f073ce966eb1f32fa6dd858c3ba301b7a87c2))

## [1.8.1](https://github.com/verana-labs/vs-agent/compare/v1.8.0...v1.8.1) (2026-02-24)


### Bug Fixes

* problem creating and search schema ([#353](https://github.com/verana-labs/vs-agent/issues/353)) ([f170f34](https://github.com/verana-labs/vs-agent/commit/f170f34b33772ae305e6720adab1d015c66c2a6f))
* update Admin Swagger API documentation ([#331](https://github.com/verana-labs/vs-agent/issues/331)) ([38a7191](https://github.com/verana-labs/vs-agent/commit/38a7191c874ab1c9e567013718bea70fb9872436))

## [1.8.0](https://github.com/verana-labs/vs-agent/compare/v1.7.3...v1.8.0) (2026-02-20)


### Features

* update base ECS schemas according to latest verifiable trust v4 ([#350](https://github.com/verana-labs/vs-agent/issues/350)) ([2520a2f](https://github.com/verana-labs/vs-agent/commit/2520a2fc3502f7ed6ab398af8f57b54a91ed6093))


### Bug Fixes

* **chatbot:** create dev version ([#347](https://github.com/verana-labs/vs-agent/issues/347)) ([969beb8](https://github.com/verana-labs/vs-agent/commit/969beb872a82d671ed3264e27bee9e133cbbaeb8))
* **chats:** add custom version ([#345](https://github.com/verana-labs/vs-agent/issues/345)) ([06ac60d](https://github.com/verana-labs/vs-agent/commit/06ac60d23dc540323d7396da5938566837fb1578))
* digestSRI calculation ([#348](https://github.com/verana-labs/vs-agent/issues/348)) ([9a1cddc](https://github.com/verana-labs/vs-agent/commit/9a1cddc5e184313cee8ba836186e2e895459f746))
* ecs schema encoding error ([91b03ef](https://github.com/verana-labs/vs-agent/commit/91b03ef0c1923c01a8bba89e8dc7d0fdd8304ad5))
* JSC parsing ([08c192f](https://github.com/verana-labs/vs-agent/commit/08c192f7219ad0a03fbcd18d8e5989f913fdcf25))
* set agentContext in WsOutboundTransport ([#352](https://github.com/verana-labs/vs-agent/issues/352)) ([a05e28a](https://github.com/verana-labs/vs-agent/commit/a05e28a2a4c641dea2574557cc63473ef25b046d))
* use verana indexer instead of blockchain API ([#349](https://github.com/verana-labs/vs-agent/issues/349)) ([f827a2b](https://github.com/verana-labs/vs-agent/commit/f827a2b2debbb424320247797884e2ca51654a13))

## [1.7.3](https://github.com/verana-labs/vs-agent/compare/v1.7.2...v1.7.3) (2026-02-16)


### Bug Fixes

* allow same version ([#339](https://github.com/verana-labs/vs-agent/issues/339)) ([9fe87d0](https://github.com/verana-labs/vs-agent/commit/9fe87d04501455178ad9af5ee53309c16d9615df))
* include devnet on urlMap ([#344](https://github.com/verana-labs/vs-agent/issues/344)) ([698b5b3](https://github.com/verana-labs/vs-agent/commit/698b5b3ba70e984787ca348ea70b623d79187721))
* upgrade chatbot demo base image ([#340](https://github.com/verana-labs/vs-agent/issues/340)) ([dd29ff3](https://github.com/verana-labs/vs-agent/commit/dd29ff3c05e209d6e9f42eb939e0aa824b2bed90))

## [1.7.2](https://github.com/verana-labs/vs-agent/compare/v1.7.1...v1.7.2) (2026-02-12)


### Bug Fixes

* add sync with main version ([#335](https://github.com/verana-labs/vs-agent/issues/335)) ([5ad461c](https://github.com/verana-labs/vs-agent/commit/5ad461c9b836926cc5c53b6c22feda0ea97f5f2e))
* docker image generation ([21a21d6](https://github.com/verana-labs/vs-agent/commit/21a21d69070b23078d428f8930792e8b3c27bf8e))
* dotenv dependency ([#333](https://github.com/verana-labs/vs-agent/issues/333)) ([7c13cc1](https://github.com/verana-labs/vs-agent/commit/7c13cc1909fde3f99506fb3de6f08da1c16360ce))
* patches on dockerfiles ([b03b138](https://github.com/verana-labs/vs-agent/commit/b03b138c4b73204612bb0f2efac926b7f20e33f2))
* properly link JSC to AnonCreds objects in Credential Type creation ([#338](https://github.com/verana-labs/vs-agent/issues/338)) ([67e0d58](https://github.com/verana-labs/vs-agent/commit/67e0d5812494a91b0190b38cb611102c6e36988c))
* scaped json schema ([#330](https://github.com/verana-labs/vs-agent/issues/330)) ([56809a8](https://github.com/verana-labs/vs-agent/commit/56809a82af3b27b2e2afb0268bfcc20c60ff24d1))

## [1.7.1](https://github.com/verana-labs/vs-agent/compare/v1.7.0...v1.7.1) (2026-01-30)


### Bug Fixes

* credential types based on JSON Schema credentials ([#325](https://github.com/verana-labs/vs-agent/issues/325)) ([c205d2f](https://github.com/verana-labs/vs-agent/commit/c205d2fd57ca0e44d89d977a7bad0e4c4e362efd))

## [1.7.0](https://github.com/verana-labs/vs-agent/compare/v1.6.0...v1.7.0) (2026-01-20)


### Features

* drop vcauthn support ([#319](https://github.com/verana-labs/vs-agent/issues/319)) ([24d662b](https://github.com/verana-labs/vs-agent/commit/24d662b97f50cf85ad949266dd548546adf155dc))


### Bug Fixes

* references to veranalabs in DockerHub ([#322](https://github.com/verana-labs/vs-agent/issues/322)) ([2a4b94e](https://github.com/verana-labs/vs-agent/commit/2a4b94e013fe8748a964647c95716c5728a8b116))
* update chart name for demo chatbot ([#320](https://github.com/verana-labs/vs-agent/issues/320)) ([eb56a6c](https://github.com/verana-labs/vs-agent/commit/eb56a6c947c9c7dfc3ca7628ffcb45d327eeb961))

## [1.6.0](https://github.com/verana-labs/vs-agent/compare/v1.5.3...v1.6.0) (2026-01-13)


### Features

* add get all VTC/JSON Schema Credentials and dynamic #whois Endpoint Update ([#263](https://github.com/verana-labs/vs-agent/issues/263)) ([c500c77](https://github.com/verana-labs/vs-agent/commit/c500c7774fbf8c01c3f86190a023ae64e5351368))
* add related JSON Schema Credential ID to credential type creati… ([#303](https://github.com/verana-labs/vs-agent/issues/303)) ([3bb1e2d](https://github.com/verana-labs/vs-agent/commit/3bb1e2d1c41a1770faef200670b70573445751d8))
* add related JSON schema, versioned trust endpoint, and anoncreds support ([#271](https://github.com/verana-labs/vs-agent/issues/271)) ([b42fbb0](https://github.com/verana-labs/vs-agent/commit/b42fbb0d9577807722eacddd460fa6f15e63d80b))
* create verifiable trust endpoint for VTC ([#249](https://github.com/verana-labs/vs-agent/issues/249)) ([4bf0e32](https://github.com/verana-labs/vs-agent/commit/4bf0e329e8e66697e42a9816dec980c06b9cbaf2))
* support issuance of VTC over DIDComm ([#270](https://github.com/verana-labs/vs-agent/issues/270)) ([cbfa878](https://github.com/verana-labs/vs-agent/commit/cbfa87863c9daab1d57b7e603b43f11531d7b245))
* Upgrade [@2060](https://github.com/2060).io/credo-ts-didcomm-mrtd 0.0.18 masterlist cache support ([#265](https://github.com/verana-labs/vs-agent/issues/265)) ([c9da927](https://github.com/verana-labs/vs-agent/commit/c9da927f48483dea20500da466013e0d1ac20dda))


### Bug Fixes

* add did:web as alternativeDid for implicit invitations ([#305](https://github.com/verana-labs/vs-agent/issues/305)) ([1c34e5f](https://github.com/verana-labs/vs-agent/commit/1c34e5f6bf293f80daeb1a5075330ee3e435a979))
* add linked-vp context and update hashing algorithm to SHA-384 ([#293](https://github.com/verana-labs/vs-agent/issues/293)) ([bccfbcd](https://github.com/verana-labs/vs-agent/commit/bccfbcd21d41504c77efb42398ba531d8bbcff8b))
* add npm latest according trusted publisher ([8f20805](https://github.com/verana-labs/vs-agent/commit/8f20805d32987b69f0c928f7130be45917b6e7c3))
* add support to legacy Ed25519VerificationKey2018 ([#258](https://github.com/verana-labs/vs-agent/issues/258)) ([84d8183](https://github.com/verana-labs/vs-agent/commit/84d8183256d4722d470d14ce23c427b748fe6723))
* allow querying anoncreds resources by object type ([#275](https://github.com/verana-labs/vs-agent/issues/275)) ([256d3e8](https://github.com/verana-labs/vs-agent/commit/256d3e8af127be06d2a4db17da55388308777b2e))
* crash when user scans credential offer invitation ([#314](https://github.com/verana-labs/vs-agent/issues/314)) ([94a3592](https://github.com/verana-labs/vs-agent/commit/94a35925bd35fcc27a39601e707b447c86319095))
* credential key generation logic and improve naming clarity ([#254](https://github.com/verana-labs/vs-agent/issues/254)) ([048bb92](https://github.com/verana-labs/vs-agent/commit/048bb926a58e7b468524044bee69af3aad4855f5))
* DID Update Flow to Conditionally Refresh Services and Remove Legacy Verification Methods ([#273](https://github.com/verana-labs/vs-agent/issues/273)) ([1bfa58b](https://github.com/verana-labs/vs-agent/commit/1bfa58b74792537f18c6345445f2ef0134e05ab1))
* fixed dev version for vs agent chart ([8694547](https://github.com/verana-labs/vs-agent/commit/86945479ce6d527585601cc33640c7a76a14ec0f))
* handle self credentials lifecycle and prevent duplicate services ([#266](https://github.com/verana-labs/vs-agent/issues/266)) ([ba72e45](https://github.com/verana-labs/vs-agent/commit/ba72e453ad9aaaed0cdc9e3d19afc9c79f8f2a26))
* implicit invitation to legacy did:web won't autorespond ([#310](https://github.com/verana-labs/vs-agent/issues/310)) ([1b62d88](https://github.com/verana-labs/vs-agent/commit/1b62d88b6840dac84a04452f23cced761a2f2d30))
* improvement remove credential and jsonschema ([#257](https://github.com/verana-labs/vs-agent/issues/257)) ([87ab904](https://github.com/verana-labs/vs-agent/commit/87ab904707651520bf7d8fe6d314e7a31d89c0e0))
* include dids update ([#267](https://github.com/verana-labs/vs-agent/issues/267)) ([51dc286](https://github.com/verana-labs/vs-agent/commit/51dc28678e5f138ca5aae1c9a507dc9af6a564fc))
* problem when alternativeDids not exists ([#312](https://github.com/verana-labs/vs-agent/issues/312)) ([b036c95](https://github.com/verana-labs/vs-agent/commit/b036c95bb0501d2acadbd4970a1e3d7bbe5fed92))
* refactor self permission for testing porpose ([#281](https://github.com/verana-labs/vs-agent/issues/281)) ([9b09186](https://github.com/verana-labs/vs-agent/commit/9b091867d14576b29ddd707a98c2aafdb7e489c3))
* reload ci new structure ([#297](https://github.com/verana-labs/vs-agent/issues/297)) ([38bad47](https://github.com/verana-labs/vs-agent/commit/38bad47f20ec541bc627cdc687c883e2eab48459))
* remove duplicate context at did creation ([#261](https://github.com/verana-labs/vs-agent/issues/261)) ([f266626](https://github.com/verana-labs/vs-agent/commit/f266626d3029be4a3bd0886d2f46404002af970a))
* remove matrix in cd ([dcb6b94](https://github.com/verana-labs/vs-agent/commit/dcb6b9401f6ff0200e3cd1a8e008bbc7debc80b3))
* repeated DID Document updates and migrate legacy verification methods ([#269](https://github.com/verana-labs/vs-agent/issues/269)) ([f667aeb](https://github.com/verana-labs/vs-agent/commit/f667aebde6902cbb0815c21fd7e85959c2ce0bd0))
* set defaults to 2060 OU data ([#313](https://github.com/verana-labs/vs-agent/issues/313)) ([1d1bfeb](https://github.com/verana-labs/vs-agent/commit/1d1bfeb55518febcfbdcd6d3e4940586e42dc4b7))
* short url processing for credential offer invitations ([#308](https://github.com/verana-labs/vs-agent/issues/308)) ([7347e1f](https://github.com/verana-labs/vs-agent/commit/7347e1f7003e78dc40ba3e0080a9cc5f0121b844))
* simplify and strengthen credential and JSON Schema credential management ([#264](https://github.com/verana-labs/vs-agent/issues/264)) ([f6cc927](https://github.com/verana-labs/vs-agent/commit/f6cc9271f9b04324cb9e887630c4b7b231d098e7))
* swager enablement is through a configuration flag ([#280](https://github.com/verana-labs/vs-agent/issues/280)) ([6d94761](https://github.com/verana-labs/vs-agent/commit/6d94761be38f9f42c6a28c05b3a1a6f55bd5475b))
* update based on Docker extension rules ([#298](https://github.com/verana-labs/vs-agent/issues/298)) ([23e644c](https://github.com/verana-labs/vs-agent/commit/23e644c138210afbf16a59ce790bf7f0681f0949))
* update didwebvh ts dependency to lastest version ([#272](https://github.com/verana-labs/vs-agent/issues/272)) ([deaa141](https://github.com/verana-labs/vs-agent/commit/deaa141740349677465bd905aafa530ff540ed65))
* update packages for trusted published ([81a4b67](https://github.com/verana-labs/vs-agent/commit/81a4b67a39060e0a47ccaf24efbc6406d6c33593))
* update structure on credentials ([#268](https://github.com/verana-labs/vs-agent/issues/268)) ([006cb0d](https://github.com/verana-labs/vs-agent/commit/006cb0d640f6dbb8d92dd43b5cbc27f6163acd16))
* Update Whois rules only when it is a service ([#295](https://github.com/verana-labs/vs-agent/issues/295)) ([a76bc48](https://github.com/verana-labs/vs-agent/commit/a76bc48a1a08369edfa914227b206ba3d4151e77))
* use helm chat logic ([#300](https://github.com/verana-labs/vs-agent/issues/300)) ([31fca49](https://github.com/verana-labs/vs-agent/commit/31fca49ea1eb243288fc910bedab5ae392b9cf20))
* use organization repo for helm action ([#299](https://github.com/verana-labs/vs-agent/issues/299)) ([f249ad1](https://github.com/verana-labs/vs-agent/commit/f249ad13887c3e37d6d232125dc1744f65fc46a5))
* use Query Parameter for resourceType ([#276](https://github.com/verana-labs/vs-agent/issues/276)) ([a6f8921](https://github.com/verana-labs/vs-agent/commit/a6f8921a8cd6e078a7bf8f5b4dc0a16dfe32c769))
* use relatedjsoncredential in place exchangeid ([#315](https://github.com/verana-labs/vs-agent/issues/315)) ([f52df39](https://github.com/verana-labs/vs-agent/commit/f52df3902352f0c21ec145374bd1d7817be556cf))
* use vpr:verana:vna-testnet in place api ([#262](https://github.com/verana-labs/vs-agent/issues/262)) ([7314b2a](https://github.com/verana-labs/vs-agent/commit/7314b2a5c850ad74819f9baefa9482ce3c53fd83))
* **VTC:** refactor update object with post method ([#283](https://github.com/verana-labs/vs-agent/issues/283)) ([6639429](https://github.com/verana-labs/vs-agent/commit/663942980d437099b4462c7853165c71bd442d26))

## [1.5.3](https://github.com/verana-labs/vs-agent/compare/v1.5.2...v1.5.3) (2025-10-08)


### Bug Fixes

* selft tr creation multikey support ([#248](https://github.com/verana-labs/vs-agent/issues/248)) ([2af6e0f](https://github.com/verana-labs/vs-agent/commit/2af6e0fdf775f2941fa282f7704cbbbb667771bc))

## [1.5.2](https://github.com/verana-labs/vs-agent/compare/v1.5.1...v1.5.2) (2025-10-06)


### Bug Fixes

* migrate DID verification methods to Multikey format ([#245](https://github.com/verana-labs/vs-agent/issues/245)) ([ac6710b](https://github.com/verana-labs/vs-agent/commit/ac6710be32f79a980c9d9477ddbedef4ba5cffe1))

## [1.5.1](https://github.com/verana-labs/vs-agent/compare/v1.5.0...v1.5.1) (2025-10-06)


### Bug Fixes

* remove PUBLIC_API_BASE_URL constant on invitation url ([#243](https://github.com/verana-labs/vs-agent/issues/243)) ([498b752](https://github.com/verana-labs/vs-agent/commit/498b752372e8abaa5736ae3fe37434be9ecc8c87))

## [1.5.0](https://github.com/verana-labs/vs-agent/compare/v1.4.0...v1.5.0) (2025-09-30)


### Features

* make storage‐update and backup configurable ([#231](https://github.com/verana-labs/vs-agent/issues/231)) ([5350103](https://github.com/verana-labs/vs-agent/commit/535010326ca0ab1fa07a693b8886e89bd608ab7a))
* support did:webvh object registration ([#227](https://github.com/verana-labs/vs-agent/issues/227)) ([ebf5f14](https://github.com/verana-labs/vs-agent/commit/ebf5f140ffda537a4cc6b2cedd7ca4425546ef4e))


### Bug Fixes

* admin port for secure endpoint ([#242](https://github.com/verana-labs/vs-agent/issues/242)) ([42c6b56](https://github.com/verana-labs/vs-agent/commit/42c6b56735e83f8c8257be6bc75993120990f3e5))
* webvh log content type ([#238](https://github.com/verana-labs/vs-agent/issues/238)) ([f330d35](https://github.com/verana-labs/vs-agent/commit/f330d3569268de16eca6480293f35eab2819fae2))

## [1.4.0](https://github.com/verana-labs/vs-agent/compare/v1.3.2...v1.4.0) (2025-09-19)


### Features

* add configurable parameters support for linked vp ([#191](https://github.com/verana-labs/vs-agent/issues/191)) ([bee8812](https://github.com/verana-labs/vs-agent/commit/bee8812a2f1e26c0d4ba9c7a460089b2d67d9516))
* add deployment requests & limits + docs ([#226](https://github.com/verana-labs/vs-agent/issues/226)) ([cc2fe52](https://github.com/verana-labs/vs-agent/commit/cc2fe524f99ba15efd39255168dd491f5241e31e))
* add health check endpoint and integrate with kubernetes for email alerts ([#198](https://github.com/verana-labs/vs-agent/issues/198)) ([1428234](https://github.com/verana-labs/vs-agent/commit/14282342f7428ac579b88e35cb04704624b34899))
* add test endpoints for verifiable credentials and presentations ([#140](https://github.com/verana-labs/vs-agent/issues/140)) ([34377b1](https://github.com/verana-labs/vs-agent/commit/34377b1725200964c5c7cd6a879abd1ce59b513c))
* add verification field to EMrtdDataSubmitMessage ([#220](https://github.com/verana-labs/vs-agent/issues/220)) ([4ab889b](https://github.com/verana-labs/vs-agent/commit/4ab889bd498e9dec938d089f129adfa5cc6995b8))
* allow legacy did:web when using did:webvh ([#222](https://github.com/verana-labs/vs-agent/issues/222)) ([bb5a3d9](https://github.com/verana-labs/vs-agent/commit/bb5a3d92692ddac2a771c16db948cdea3d545911))
* default redirect in invitation endpoint to true ([#158](https://github.com/verana-labs/vs-agent/issues/158)) ([ec208e7](https://github.com/verana-labs/vs-agent/commit/ec208e7405054c19e96e742b69ff5772677e1bda))
* did:webvh creation support ([#206](https://github.com/verana-labs/vs-agent/issues/206)) ([fc2a87d](https://github.com/verana-labs/vs-agent/commit/fc2a87d1a6f3f448566173ceb31e69ad960f0f4d))
* enable eMRTD authenticity and integrity vs-agent ([#207](https://github.com/verana-labs/vs-agent/issues/207)) ([6a52d52](https://github.com/verana-labs/vs-agent/commit/6a52d5218dc08c57620bc9fa67abc152c0c60dcf))
* make public api server a nestjs app ([#169](https://github.com/verana-labs/vs-agent/issues/169)) ([16ca1ae](https://github.com/verana-labs/vs-agent/commit/16ca1aef5fa63b01f496a157cb37653649be601d))
* remove redundant environment variables ([#162](https://github.com/verana-labs/vs-agent/issues/162)) ([a9b13e5](https://github.com/verana-labs/vs-agent/commit/a9b13e52a4179374d08794042087df5cc657ac40))
* set public API and endpoints from public DID ([#175](https://github.com/verana-labs/vs-agent/issues/175)) ([3e67f75](https://github.com/verana-labs/vs-agent/commit/3e67f75faee4dc3b28be413658793b309dd5a783))
* support DIDComm and self-signed Verifiable Trust on did:webvh ([#212](https://github.com/verana-labs/vs-agent/issues/212)) ([941f566](https://github.com/verana-labs/vs-agent/commit/941f5660fd31d497534434bc577b865ce8dfc382))
* Update credo-ts-didcomm-mrtd version 0.0.15 ([#211](https://github.com/verana-labs/vs-agent/issues/211)) ([4c37015](https://github.com/verana-labs/vs-agent/commit/4c37015218d323f67e80415074ad67a316c2e0b3))
* Update credo-ts-didcomm-mrtd version 0.0.16 ([#216](https://github.com/verana-labs/vs-agent/issues/216)) ([713ce97](https://github.com/verana-labs/vs-agent/commit/713ce97f58e3fc6cff67a753624106427eda3a0b))
* Update model packages ([#219](https://github.com/verana-labs/vs-agent/issues/219)) ([13d2985](https://github.com/verana-labs/vs-agent/commit/13d298577f94be3d1cca54ddc74551bf94b09d1e))


### Bug Fixes

* add data.json to dockerfile ([#142](https://github.com/verana-labs/vs-agent/issues/142)) ([4f2b125](https://github.com/verana-labs/vs-agent/commit/4f2b125b090f8798762b43b36653d48e349ba8ff))
* add patch files to docker agent ([#214](https://github.com/verana-labs/vs-agent/issues/214)) ([909b04c](https://github.com/verana-labs/vs-agent/commit/909b04cd1f8b9694be79027ac746e1d4d0fd0b64))
* add patch to docker files ([#215](https://github.com/verana-labs/vs-agent/issues/215)) ([f063dd4](https://github.com/verana-labs/vs-agent/commit/f063dd4e4c70089226f1cb4991824375b2d80aac))
* add public did method selector to Helm chart ([#223](https://github.com/verana-labs/vs-agent/issues/223)) ([8d2b032](https://github.com/verana-labs/vs-agent/commit/8d2b032731780a66e1e769d29ecffe566892e02a))
* add release please ([#173](https://github.com/verana-labs/vs-agent/issues/173)) ([62abf46](https://github.com/verana-labs/vs-agent/commit/62abf4650b2760902d539d422aab37a2aceb751c))
* add root release please ([#185](https://github.com/verana-labs/vs-agent/issues/185)) ([bbbb0a6](https://github.com/verana-labs/vs-agent/commit/bbbb0a670659ff73e92dd79b0563fb7f2b8ebd09))
* add updateAllPackages ([#180](https://github.com/verana-labs/vs-agent/issues/180)) ([03e9a40](https://github.com/verana-labs/vs-agent/commit/03e9a4050b5b7b54834f4bdc378eee83fcc1ffc6))
* alsoKnownAs in legacy did:web ([#225](https://github.com/verana-labs/vs-agent/issues/225)) ([ddcc8ec](https://github.com/verana-labs/vs-agent/commit/ddcc8ec4df90aa6498065a1eb688dce9ba88eb59))
* anoncreds objects issuer id for legacy did:web ([#224](https://github.com/verana-labs/vs-agent/issues/224)) ([8a387da](https://github.com/verana-labs/vs-agent/commit/8a387da7410d569bd0387b4f0088226f1aaf030d))
* AnonCreds service not added to DID Document ([#168](https://github.com/verana-labs/vs-agent/issues/168)) ([94f0885](https://github.com/verana-labs/vs-agent/commit/94f088524c6e5b435b241031bacc60bbb98422d1))
* avoid regenerating self-signed cert on every request ([#202](https://github.com/verana-labs/vs-agent/issues/202)) ([f458574](https://github.com/verana-labs/vs-agent/commit/f4585742df52fa301c5cdbb08218a5cdb3afb3bc))
* change components name ([#183](https://github.com/verana-labs/vs-agent/issues/183)) ([8a23fc3](https://github.com/verana-labs/vs-agent/commit/8a23fc33513b8f63cf2e0f844055fe0fe260521c))
* correct structure of self-signed DID document ([#196](https://github.com/verana-labs/vs-agent/issues/196)) ([4df0d5c](https://github.com/verana-labs/vs-agent/commit/4df0d5ca842f23c79bcc4252ab13d94a598fcdb9))
* data.json copy in vs-agent Dockerfile ([#161](https://github.com/verana-labs/vs-agent/issues/161)) ([58eab26](https://github.com/verana-labs/vs-agent/commit/58eab26a19522829f47c2aa71fe8d8822dc4356d))
* don't recreate DIDComm keys at every startup ([#188](https://github.com/verana-labs/vs-agent/issues/188)) ([c5f8602](https://github.com/verana-labs/vs-agent/commit/c5f8602da21fd10cfa096427fcdb887d4b2072c0))
* improvement record validation ([#210](https://github.com/verana-labs/vs-agent/issues/210)) ([074ac00](https://github.com/verana-labs/vs-agent/commit/074ac00035ccbf6d22db8ecbbf548dab7410ade0))
* increase request limit to 5MB on nestjs demo ([#190](https://github.com/verana-labs/vs-agent/issues/190)) ([113c4a3](https://github.com/verana-labs/vs-agent/commit/113c4a31bcea42acff066692c443b0a00e061cc0))
* invitation to public services using pthid ([#92](https://github.com/verana-labs/vs-agent/issues/92)) ([1ab0c64](https://github.com/verana-labs/vs-agent/commit/1ab0c64b85cc10f615eacd0b4105a3fefd9ac9e9))
* local schemas digest sri ([#205](https://github.com/verana-labs/vs-agent/issues/205)) ([accc11f](https://github.com/verana-labs/vs-agent/commit/accc11f9252ad6459c26ad7d6682536cfe69aa9a))
* provide local default schema ([#204](https://github.com/verana-labs/vs-agent/issues/204)) ([86509b6](https://github.com/verana-labs/vs-agent/commit/86509b6349f75ac30e6a733d9a8e0820780be9fe))
* release please ([#178](https://github.com/verana-labs/vs-agent/issues/178)) ([b143702](https://github.com/verana-labs/vs-agent/commit/b1437022d828d684c8655762152692ab86cc046a))
* release please config ([#177](https://github.com/verana-labs/vs-agent/issues/177)) ([54753ac](https://github.com/verana-labs/vs-agent/commit/54753acac82b5ecbec23333b1844aa3e95ec6eb6))
* remove node-workspace ([#181](https://github.com/verana-labs/vs-agent/issues/181)) ([59c0b33](https://github.com/verana-labs/vs-agent/commit/59c0b3383d2e07b151480d0f8cb772a070e58e3b))
* Remove PUT method from exposed port configuration ([#187](https://github.com/verana-labs/vs-agent/issues/187)) ([f312009](https://github.com/verana-labs/vs-agent/commit/f312009c120cecb14fae0a30de7d091ecefdb5f9))
* remove unused anoncreds URL ([#174](https://github.com/verana-labs/vs-agent/issues/174)) ([efd4bbf](https://github.com/verana-labs/vs-agent/commit/efd4bbf4410052394e5961c22f812f830f26ecc5))
* return legacy did:web document when resolving legacy did ([#228](https://github.com/verana-labs/vs-agent/issues/228)) ([d194f28](https://github.com/verana-labs/vs-agent/commit/d194f28b59057eb30e4a76131567bd4f3837f60b))
* some adjustments for self-signed VTR ([#217](https://github.com/verana-labs/vs-agent/issues/217)) ([fe43cbe](https://github.com/verana-labs/vs-agent/commit/fe43cbe6a43dadaddf603d3a6d10ec9bad74a97f))
* support tpl on eventsBaseUrl ([#171](https://github.com/verana-labs/vs-agent/issues/171)) ([3cf0021](https://github.com/verana-labs/vs-agent/commit/3cf00213fc0e0696f7036861b949134b921f2561))
* update permission response ([#208](https://github.com/verana-labs/vs-agent/issues/208)) ([8e32311](https://github.com/verana-labs/vs-agent/commit/8e32311555eb1cc186759432c338311df547a6b6))
* update retrieve json schema ([#197](https://github.com/verana-labs/vs-agent/issues/197)) ([aafd763](https://github.com/verana-labs/vs-agent/commit/aafd763895449625e759b329350113b89044ab9a))
* update-release-please ([#179](https://github.com/verana-labs/vs-agent/issues/179)) ([7caa09c](https://github.com/verana-labs/vs-agent/commit/7caa09c0e9e1d5b642fdbb087e663f487b7e994b))
* vs-agent version ([#165](https://github.com/verana-labs/vs-agent/issues/165)) ([94fb01d](https://github.com/verana-labs/vs-agent/commit/94fb01d2a31a7394a98c5472eb28450dc7da8bfa))


### Reverts

* last stable version ([6560d8b](https://github.com/verana-labs/vs-agent/commit/6560d8b743525fb041aee1719b0c11a1bdde46c0))

## [1.4.0](https://github.com/verana-labs/vs-agent/compare/v1.3.2...v1.4.0) (2025-09-16)


### Features

* add configurable parameters support for linked vp ([#191](https://github.com/verana-labs/vs-agent/issues/191)) ([bee8812](https://github.com/verana-labs/vs-agent/commit/bee8812a2f1e26c0d4ba9c7a460089b2d67d9516))
* add deployment requests & limits + docs ([#226](https://github.com/verana-labs/vs-agent/issues/226)) ([cc2fe52](https://github.com/verana-labs/vs-agent/commit/cc2fe524f99ba15efd39255168dd491f5241e31e))
* add health check endpoint and integrate with kubernetes for email alerts ([#198](https://github.com/verana-labs/vs-agent/issues/198)) ([1428234](https://github.com/verana-labs/vs-agent/commit/14282342f7428ac579b88e35cb04704624b34899))
* add test endpoints for verifiable credentials and presentations ([#140](https://github.com/verana-labs/vs-agent/issues/140)) ([34377b1](https://github.com/verana-labs/vs-agent/commit/34377b1725200964c5c7cd6a879abd1ce59b513c))
* add verification field to EMrtdDataSubmitMessage ([#220](https://github.com/verana-labs/vs-agent/issues/220)) ([4ab889b](https://github.com/verana-labs/vs-agent/commit/4ab889bd498e9dec938d089f129adfa5cc6995b8))
* allow legacy did:web when using did:webvh ([#222](https://github.com/verana-labs/vs-agent/issues/222)) ([bb5a3d9](https://github.com/verana-labs/vs-agent/commit/bb5a3d92692ddac2a771c16db948cdea3d545911))
* default redirect in invitation endpoint to true ([#158](https://github.com/verana-labs/vs-agent/issues/158)) ([ec208e7](https://github.com/verana-labs/vs-agent/commit/ec208e7405054c19e96e742b69ff5772677e1bda))
* did:webvh creation support ([#206](https://github.com/verana-labs/vs-agent/issues/206)) ([fc2a87d](https://github.com/verana-labs/vs-agent/commit/fc2a87d1a6f3f448566173ceb31e69ad960f0f4d))
* enable eMRTD authenticity and integrity vs-agent ([#207](https://github.com/verana-labs/vs-agent/issues/207)) ([6a52d52](https://github.com/verana-labs/vs-agent/commit/6a52d5218dc08c57620bc9fa67abc152c0c60dcf))
* make public api server a nestjs app ([#169](https://github.com/verana-labs/vs-agent/issues/169)) ([16ca1ae](https://github.com/verana-labs/vs-agent/commit/16ca1aef5fa63b01f496a157cb37653649be601d))
* remove redundant environment variables ([#162](https://github.com/verana-labs/vs-agent/issues/162)) ([a9b13e5](https://github.com/verana-labs/vs-agent/commit/a9b13e52a4179374d08794042087df5cc657ac40))
* set public API and endpoints from public DID ([#175](https://github.com/verana-labs/vs-agent/issues/175)) ([3e67f75](https://github.com/verana-labs/vs-agent/commit/3e67f75faee4dc3b28be413658793b309dd5a783))
* support DIDComm and self-signed Verifiable Trust on did:webvh ([#212](https://github.com/verana-labs/vs-agent/issues/212)) ([941f566](https://github.com/verana-labs/vs-agent/commit/941f5660fd31d497534434bc577b865ce8dfc382))
* Update credo-ts-didcomm-mrtd version 0.0.15 ([#211](https://github.com/verana-labs/vs-agent/issues/211)) ([4c37015](https://github.com/verana-labs/vs-agent/commit/4c37015218d323f67e80415074ad67a316c2e0b3))
* Update credo-ts-didcomm-mrtd version 0.0.16 ([#216](https://github.com/verana-labs/vs-agent/issues/216)) ([713ce97](https://github.com/verana-labs/vs-agent/commit/713ce97f58e3fc6cff67a753624106427eda3a0b))
* Update model packages ([#219](https://github.com/verana-labs/vs-agent/issues/219)) ([13d2985](https://github.com/verana-labs/vs-agent/commit/13d298577f94be3d1cca54ddc74551bf94b09d1e))


### Bug Fixes

* add data.json to dockerfile ([#142](https://github.com/verana-labs/vs-agent/issues/142)) ([4f2b125](https://github.com/verana-labs/vs-agent/commit/4f2b125b090f8798762b43b36653d48e349ba8ff))
* add patch files to docker agent ([#214](https://github.com/verana-labs/vs-agent/issues/214)) ([909b04c](https://github.com/verana-labs/vs-agent/commit/909b04cd1f8b9694be79027ac746e1d4d0fd0b64))
* add patch to docker files ([#215](https://github.com/verana-labs/vs-agent/issues/215)) ([f063dd4](https://github.com/verana-labs/vs-agent/commit/f063dd4e4c70089226f1cb4991824375b2d80aac))
* add public did method selector to Helm chart ([#223](https://github.com/verana-labs/vs-agent/issues/223)) ([8d2b032](https://github.com/verana-labs/vs-agent/commit/8d2b032731780a66e1e769d29ecffe566892e02a))
* add release please ([#173](https://github.com/verana-labs/vs-agent/issues/173)) ([62abf46](https://github.com/verana-labs/vs-agent/commit/62abf4650b2760902d539d422aab37a2aceb751c))
* add root release please ([#185](https://github.com/verana-labs/vs-agent/issues/185)) ([bbbb0a6](https://github.com/verana-labs/vs-agent/commit/bbbb0a670659ff73e92dd79b0563fb7f2b8ebd09))
* add updateAllPackages ([#180](https://github.com/verana-labs/vs-agent/issues/180)) ([03e9a40](https://github.com/verana-labs/vs-agent/commit/03e9a4050b5b7b54834f4bdc378eee83fcc1ffc6))
* alsoKnownAs in legacy did:web ([#225](https://github.com/verana-labs/vs-agent/issues/225)) ([ddcc8ec](https://github.com/verana-labs/vs-agent/commit/ddcc8ec4df90aa6498065a1eb688dce9ba88eb59))
* anoncreds objects issuer id for legacy did:web ([#224](https://github.com/verana-labs/vs-agent/issues/224)) ([8a387da](https://github.com/verana-labs/vs-agent/commit/8a387da7410d569bd0387b4f0088226f1aaf030d))
* AnonCreds service not added to DID Document ([#168](https://github.com/verana-labs/vs-agent/issues/168)) ([94f0885](https://github.com/verana-labs/vs-agent/commit/94f088524c6e5b435b241031bacc60bbb98422d1))
* avoid regenerating self-signed cert on every request ([#202](https://github.com/verana-labs/vs-agent/issues/202)) ([f458574](https://github.com/verana-labs/vs-agent/commit/f4585742df52fa301c5cdbb08218a5cdb3afb3bc))
* change components name ([#183](https://github.com/verana-labs/vs-agent/issues/183)) ([8a23fc3](https://github.com/verana-labs/vs-agent/commit/8a23fc33513b8f63cf2e0f844055fe0fe260521c))
* correct structure of self-signed DID document ([#196](https://github.com/verana-labs/vs-agent/issues/196)) ([4df0d5c](https://github.com/verana-labs/vs-agent/commit/4df0d5ca842f23c79bcc4252ab13d94a598fcdb9))
* data.json copy in vs-agent Dockerfile ([#161](https://github.com/verana-labs/vs-agent/issues/161)) ([58eab26](https://github.com/verana-labs/vs-agent/commit/58eab26a19522829f47c2aa71fe8d8822dc4356d))
* don't recreate DIDComm keys at every startup ([#188](https://github.com/verana-labs/vs-agent/issues/188)) ([c5f8602](https://github.com/verana-labs/vs-agent/commit/c5f8602da21fd10cfa096427fcdb887d4b2072c0))
* improvement record validation ([#210](https://github.com/verana-labs/vs-agent/issues/210)) ([074ac00](https://github.com/verana-labs/vs-agent/commit/074ac00035ccbf6d22db8ecbbf548dab7410ade0))
* increase request limit to 5MB on nestjs demo ([#190](https://github.com/verana-labs/vs-agent/issues/190)) ([113c4a3](https://github.com/verana-labs/vs-agent/commit/113c4a31bcea42acff066692c443b0a00e061cc0))
* invitation to public services using pthid ([#92](https://github.com/verana-labs/vs-agent/issues/92)) ([1ab0c64](https://github.com/verana-labs/vs-agent/commit/1ab0c64b85cc10f615eacd0b4105a3fefd9ac9e9))
* local schemas digest sri ([#205](https://github.com/verana-labs/vs-agent/issues/205)) ([accc11f](https://github.com/verana-labs/vs-agent/commit/accc11f9252ad6459c26ad7d6682536cfe69aa9a))
* provide local default schema ([#204](https://github.com/verana-labs/vs-agent/issues/204)) ([86509b6](https://github.com/verana-labs/vs-agent/commit/86509b6349f75ac30e6a733d9a8e0820780be9fe))
* release please ([#178](https://github.com/verana-labs/vs-agent/issues/178)) ([b143702](https://github.com/verana-labs/vs-agent/commit/b1437022d828d684c8655762152692ab86cc046a))
* release please config ([#177](https://github.com/verana-labs/vs-agent/issues/177)) ([54753ac](https://github.com/verana-labs/vs-agent/commit/54753acac82b5ecbec23333b1844aa3e95ec6eb6))
* remove node-workspace ([#181](https://github.com/verana-labs/vs-agent/issues/181)) ([59c0b33](https://github.com/verana-labs/vs-agent/commit/59c0b3383d2e07b151480d0f8cb772a070e58e3b))
* Remove PUT method from exposed port configuration ([#187](https://github.com/verana-labs/vs-agent/issues/187)) ([f312009](https://github.com/verana-labs/vs-agent/commit/f312009c120cecb14fae0a30de7d091ecefdb5f9))
* remove unused anoncreds URL ([#174](https://github.com/verana-labs/vs-agent/issues/174)) ([efd4bbf](https://github.com/verana-labs/vs-agent/commit/efd4bbf4410052394e5961c22f812f830f26ecc5))
* return legacy did:web document when resolving legacy did ([#228](https://github.com/verana-labs/vs-agent/issues/228)) ([d194f28](https://github.com/verana-labs/vs-agent/commit/d194f28b59057eb30e4a76131567bd4f3837f60b))
* some adjustments for self-signed VTR ([#217](https://github.com/verana-labs/vs-agent/issues/217)) ([fe43cbe](https://github.com/verana-labs/vs-agent/commit/fe43cbe6a43dadaddf603d3a6d10ec9bad74a97f))
* support tpl on eventsBaseUrl ([#171](https://github.com/verana-labs/vs-agent/issues/171)) ([3cf0021](https://github.com/verana-labs/vs-agent/commit/3cf00213fc0e0696f7036861b949134b921f2561))
* update permission response ([#208](https://github.com/verana-labs/vs-agent/issues/208)) ([8e32311](https://github.com/verana-labs/vs-agent/commit/8e32311555eb1cc186759432c338311df547a6b6))
* update retrieve json schema ([#197](https://github.com/verana-labs/vs-agent/issues/197)) ([aafd763](https://github.com/verana-labs/vs-agent/commit/aafd763895449625e759b329350113b89044ab9a))
* update-release-please ([#179](https://github.com/verana-labs/vs-agent/issues/179)) ([7caa09c](https://github.com/verana-labs/vs-agent/commit/7caa09c0e9e1d5b642fdbb087e663f487b7e994b))
* vs-agent version ([#165](https://github.com/verana-labs/vs-agent/issues/165)) ([94fb01d](https://github.com/verana-labs/vs-agent/commit/94fb01d2a31a7394a98c5472eb28450dc7da8bfa))
