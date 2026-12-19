# NOSTR API DEFINITION


A nostr request will take the same parameter and give the same response as an http request, but it will use nostr as transport, to do that it will send encrypted events to the server public key, in the event 6 thing are required:
- __rpcName__: string containing the name of the method
- __params__: a map with the all the url params for the method
- __query__: a map with the the url query for the method
- __body__: the body of the method request
- __requestId__: id of the request to be able to get a response

The nostr server will send back a message response, and inside the body there will also be a __requestId__ to identify the request this response is answering

## LightningPub NOSTR Methods
### These are the nostr methods the client implements to communicate with the API via nostr

- AddApp
  - auth type: __Admin__
  - input: [AddAppRequest](#AddAppRequest)
  - output: [AuthApp](#AuthApp)

- AddPeer
  - auth type: __Admin__
  - input: [AddPeerRequest](#AddPeerRequest)
  - This methods has an __empty__ __response__ body

- AddProduct
  - auth type: __User__
  - input: [AddProductRequest](#AddProductRequest)
  - output: [Product](#Product)

- AddUserOffer
  - auth type: __User__
  - input: [OfferCreateRequest](#OfferCreateRequest)
  - output: [OfferId](#OfferId)

- AdminSendCoins
  - auth type: __Admin__
  - input: [AdminSendCoinsRequest](#AdminSendCoinsRequest)
  - output: [AdminSendCoinsResponse](#AdminSendCoinsResponse)

- AdminSendUserToUser
  - auth type: __Admin__
  - input: [AdminSendUserToUserRequest](#AdminSendUserToUserRequest)
  - output: [AdminSendUserToUserResponse](#AdminSendUserToUserResponse)

- AuthApp
  - auth type: __Admin__
  - input: [AuthAppRequest](#AuthAppRequest)
  - output: [AuthApp](#AuthApp)

- AuthorizeManage
  - auth type: __User__
  - input: [ManageAuthorizationRequest](#ManageAuthorizationRequest)
  - output: [ManageAuthorization](#ManageAuthorization)

- BanDebit
  - auth type: __User__
  - input: [DebitOperation](#DebitOperation)
  - This methods has an __empty__ __response__ body

- BanUser
  - auth type: __Admin__
  - input: [BanUserRequest](#BanUserRequest)
  - output: [BanUserResponse](#BanUserResponse)

- BatchUser
  - auth type: __User__
  - This methods has an __empty__ __request__ body
  - This methods has an __empty__ __response__ body

- BumpTx
  - auth type: __Admin__
  - input: [BumpTx](#BumpTx)
  - This methods has an __empty__ __response__ body

- CloseChannel
  - auth type: __Admin__
  - input: [CloseChannelRequest](#CloseChannelRequest)
  - output: [CloseChannelResponse](#CloseChannelResponse)

- CreateOneTimeInviteLink
  - auth type: __Admin__
  - input: [CreateOneTimeInviteLinkRequest](#CreateOneTimeInviteLinkRequest)
  - output: [CreateOneTimeInviteLinkResponse](#CreateOneTimeInviteLinkResponse)

- DecodeInvoice
  - auth type: __User__
  - input: [DecodeInvoiceRequest](#DecodeInvoiceRequest)
  - output: [DecodeInvoiceResponse](#DecodeInvoiceResponse)

- DeleteUserOffer
  - auth type: __User__
  - input: [OfferId](#OfferId)
  - This methods has an __empty__ __response__ body

- EditDebit
  - auth type: __User__
  - input: [DebitAuthorizationRequest](#DebitAuthorizationRequest)
  - This methods has an __empty__ __response__ body

- EnrollAdminToken
  - auth type: __GuestWithPub__
  - input: [EnrollAdminTokenRequest](#EnrollAdminTokenRequest)
  - This methods has an __empty__ __response__ body

- EnrollMessagingToken
  - auth type: __User__
  - input: [MessagingToken](#MessagingToken)
  - This methods has an __empty__ __response__ body

- GetAdminInvoiceSwapQuotes
  - auth type: __Admin__
  - input: [InvoiceSwapRequest](#InvoiceSwapRequest)
  - output: [InvoiceSwapQuoteList](#InvoiceSwapQuoteList)

- GetAdminNodeSettings
  - auth type: __Admin__
  - This methods has an __empty__ __request__ body
  - output: [AdminNodeSettings](#AdminNodeSettings)

- GetAdminOnchainConfSettings
  - auth type: __Admin__
  - This methods has an __empty__ __request__ body
  - output: [AdminOnchainConfSettings](#AdminOnchainConfSettings)

- GetAdminTransactionSwapQuotes
  - auth type: __Admin__
  - input: [TransactionSwapRequest](#TransactionSwapRequest)
  - output: [TransactionSwapQuoteList](#TransactionSwapQuoteList)

- GetAppsMetrics
  - auth type: __Metrics__
  - input: [AppsMetricsRequest](#AppsMetricsRequest)
  - output: [AppsMetrics](#AppsMetrics)

- GetAssetsAndLiabilities
  - auth type: __Admin__
  - input: [AssetsAndLiabilitiesReq](#AssetsAndLiabilitiesReq)
  - output: [AssetsAndLiabilities](#AssetsAndLiabilities)

- GetAssetsAndLiabilitiesV2
  - auth type: __Admin__
  - input: [AssetsAndLiabilitiesReqV2](#AssetsAndLiabilitiesReqV2)
  - output: [AssetsAndLiabilitiesV2](#AssetsAndLiabilitiesV2)

- GetBundleMetrics
  - auth type: __Metrics__
  - input: [LatestBundleMetricReq](#LatestBundleMetricReq)
  - output: [BundleMetrics](#BundleMetrics)

- GetDebitAuthorizations
  - auth type: __User__
  - This methods has an __empty__ __request__ body
  - output: [DebitAuthorizations](#DebitAuthorizations)

- GetErrorStats
  - auth type: __Metrics__
  - This methods has an __empty__ __request__ body
  - output: [ErrorStats](#ErrorStats)

- GetFailedOutgoingPayments
  - auth type: __Metrics__
  - input: [FailedOutgoingPaymentsRequest](#FailedOutgoingPaymentsRequest)
  - output: [FailedOutgoingPayments](#FailedOutgoingPayments)

- GetHttpCreds
  - auth type: __User__
  - This methods has an __empty__ __request__ body
  - output: [HttpCreds](#HttpCreds)

- GetInviteLinkState
  - auth type: __Admin__
  - input: [GetInviteTokenStateRequest](#GetInviteTokenStateRequest)
  - output: [GetInviteTokenStateResponse](#GetInviteTokenStateResponse)

- GetLNURLChannelLink
  - auth type: __User__
  - This methods has an __empty__ __request__ body
  - output: [LnurlLinkResponse](#LnurlLinkResponse)

- GetLiveDebitRequests
  - auth type: __User__
  - This methods has an __empty__ __request__ body
  - output: [LiveDebitRequest](#LiveDebitRequest)

- GetLiveManageRequests
  - auth type: __User__
  - This methods has an __empty__ __request__ body
  - output: [LiveManageRequest](#LiveManageRequest)

- GetLiveUserOperations
  - auth type: __User__
  - This methods has an __empty__ __request__ body
  - output: [LiveUserOperation](#LiveUserOperation)

- GetLndForwardingMetrics
  - auth type: __Metrics__
  - input: [LndMetricsRequest](#LndMetricsRequest)
  - output: [LndForwardingMetrics](#LndForwardingMetrics)

- GetLndMetrics
  - auth type: __Metrics__
  - input: [LndMetricsRequest](#LndMetricsRequest)
  - output: [LndMetrics](#LndMetrics)

- GetLnurlPayLink
  - auth type: __User__
  - This methods has an __empty__ __request__ body
  - output: [LnurlLinkResponse](#LnurlLinkResponse)

- GetLnurlWithdrawLink
  - auth type: __User__
  - This methods has an __empty__ __request__ body
  - output: [LnurlLinkResponse](#LnurlLinkResponse)

- GetManageAuthorizations
  - auth type: __User__
  - This methods has an __empty__ __request__ body
  - output: [ManageAuthorizations](#ManageAuthorizations)

- GetMigrationUpdate
  - auth type: __User__
  - This methods has an __empty__ __request__ body
  - output: [MigrationUpdate](#MigrationUpdate)

- GetPaymentDestinations
  - auth type: __Metrics__
  - input: [PaymentDestinationsRequest](#PaymentDestinationsRequest)
  - output: [PaymentDestinations](#PaymentDestinations)

- GetPaymentState
  - auth type: __User__
  - input: [GetPaymentStateRequest](#GetPaymentStateRequest)
  - output: [PaymentState](#PaymentState)

- GetProvidersDisruption
  - auth type: __Metrics__
  - This methods has an __empty__ __request__ body
  - output: [ProvidersDisruption](#ProvidersDisruption)

- GetSeed
  - auth type: __Admin__
  - This methods has an __empty__ __request__ body
  - output: [LndSeed](#LndSeed)

- GetSingleBundleMetrics
  - auth type: __Metrics__
  - input: [SingleMetricReq](#SingleMetricReq)
  - output: [BundleData](#BundleData)

- GetSingleUsageMetrics
  - auth type: __Metrics__
  - input: [SingleMetricReq](#SingleMetricReq)
  - output: [UsageMetricTlv](#UsageMetricTlv)

- GetTransactionSwapQuotes
  - auth type: __User__
  - input: [TransactionSwapRequest](#TransactionSwapRequest)
  - output: [TransactionSwapQuoteList](#TransactionSwapQuoteList)

- GetUsageMetrics
  - auth type: __Metrics__
  - input: [LatestUsageMetricReq](#LatestUsageMetricReq)
  - output: [UsageMetrics](#UsageMetrics)

- GetUserInfo
  - auth type: __User__
  - This methods has an __empty__ __request__ body
  - output: [UserInfo](#UserInfo)

- GetUserOffer
  - auth type: __User__
  - input: [OfferId](#OfferId)
  - output: [OfferConfig](#OfferConfig)

- GetUserOfferInvoices
  - auth type: __User__
  - input: [GetUserOfferInvoicesReq](#GetUserOfferInvoicesReq)
  - output: [OfferInvoices](#OfferInvoices)

- GetUserOffers
  - auth type: __User__
  - This methods has an __empty__ __request__ body
  - output: [UserOffers](#UserOffers)

- GetUserOperations
  - auth type: __User__
  - input: [GetUserOperationsRequest](#GetUserOperationsRequest)
  - output: [GetUserOperationsResponse](#GetUserOperationsResponse)

- GetUserOperationsFromAdmin
  - auth type: __Admin__
  - input: [GetUserOperationsFromAdminRequest](#GetUserOperationsFromAdminRequest)
  - output: [GetUserOperationsFromAdminResponse](#GetUserOperationsFromAdminResponse)

- GetUsersAdminInfo
  - auth type: __Admin__
  - input: [UsersAdminInfoRequest](#UsersAdminInfoRequest)
  - output: [UsersAdminInfo](#UsersAdminInfo)

- LinkNPubThroughToken
  - auth type: __GuestWithPub__
  - input: [LinkNPubThroughTokenRequest](#LinkNPubThroughTokenRequest)
  - This methods has an __empty__ __response__ body

- ListAdminInvoiceSwaps
  - auth type: __Admin__
  - This methods has an __empty__ __request__ body
  - output: [InvoiceSwapsList](#InvoiceSwapsList)

- ListAdminTxSwaps
  - auth type: __Admin__
  - This methods has an __empty__ __request__ body
  - output: [TxSwapsList](#TxSwapsList)

- ListChannels
  - auth type: __Admin__
  - This methods has an __empty__ __request__ body
  - output: [LndChannels](#LndChannels)

- ListPeers
  - auth type: __Admin__
  - This methods has an __empty__ __request__ body
  - output: [LndPeers](#LndPeers)

- ListTxSwaps
  - auth type: __User__
  - This methods has an __empty__ __request__ body
  - output: [TxSwapsList](#TxSwapsList)

- ListUtxos
  - auth type: __Admin__
  - This methods has an __empty__ __request__ body
  - output: [LndUtxos](#LndUtxos)

- LndGetInfo
  - auth type: __Admin__
  - input: [LndGetInfoRequest](#LndGetInfoRequest)
  - output: [LndGetInfoResponse](#LndGetInfoResponse)

- NewAddress
  - auth type: __User__
  - input: [NewAddressRequest](#NewAddressRequest)
  - output: [NewAddressResponse](#NewAddressResponse)

- NewInvoice
  - auth type: __User__
  - input: [NewInvoiceRequest](#NewInvoiceRequest)
  - output: [NewInvoiceResponse](#NewInvoiceResponse)

- NewProductInvoice
  - auth type: __User__
  - the request url __query__ can take the following string items:
    - id
  - This methods has an __empty__ __request__ body
  - output: [NewInvoiceResponse](#NewInvoiceResponse)

- OpenChannel
  - auth type: __Admin__
  - input: [OpenChannelRequest](#OpenChannelRequest)
  - output: [OpenChannelResponse](#OpenChannelResponse)

- PayAddress
  - auth type: __User__
  - input: [PayAddressRequest](#PayAddressRequest)
  - output: [PayAddressResponse](#PayAddressResponse)

- PayAdminInvoiceSwap
  - auth type: __Admin__
  - input: [PayAdminInvoiceSwapRequest](#PayAdminInvoiceSwapRequest)
  - output: [AdminInvoiceSwapResponse](#AdminInvoiceSwapResponse)

- PayAdminTransactionSwap
  - auth type: __Admin__
  - input: [PayAdminTransactionSwapRequest](#PayAdminTransactionSwapRequest)
  - output: [AdminTxSwapResponse](#AdminTxSwapResponse)

- PayInvoice
  - auth type: __User__
  - input: [PayInvoiceRequest](#PayInvoiceRequest)
  - output: [PayInvoiceResponse](#PayInvoiceResponse)

- PingSubProcesses
  - auth type: __Metrics__
  - This methods has an __empty__ __request__ body
  - This methods has an __empty__ __response__ body

- RefundAdminInvoiceSwap
  - auth type: __Admin__
  - input: [RefundAdminInvoiceSwapRequest](#RefundAdminInvoiceSwapRequest)
  - output: [AdminInvoiceSwapResponse](#AdminInvoiceSwapResponse)

- ResetDebit
  - auth type: __User__
  - input: [DebitOperation](#DebitOperation)
  - This methods has an __empty__ __response__ body

- ResetManage
  - auth type: __User__
  - input: [ManageOperation](#ManageOperation)
  - This methods has an __empty__ __response__ body

- ResetMetricsStorages
  - auth type: __Metrics__
  - This methods has an __empty__ __request__ body
  - This methods has an __empty__ __response__ body

- RespondToDebit
  - auth type: __User__
  - input: [DebitResponse](#DebitResponse)
  - This methods has an __empty__ __response__ body

- SetUserInvited
  - auth type: __Admin__
  - input: [SetUserInvitedRequest](#SetUserInvitedRequest)
  - This methods has an __empty__ __response__ body

- SubToWebRtcCandidates
  - auth type: __Metrics__
  - This methods has an __empty__ __request__ body
  - output: [WebRtcCandidate](#WebRtcCandidate)

- SubmitWebRtcMessage
  - auth type: __Metrics__
  - input: [WebRtcMessage](#WebRtcMessage)
  - output: [WebRtcAnswer](#WebRtcAnswer)

- UpdateAdminNodeSettings
  - auth type: __Admin__
  - input: [UpdateAdminNodeSettingsRequest](#UpdateAdminNodeSettingsRequest)
  - output: [AdminNodeSettings](#AdminNodeSettings)

- UpdateAdminOnchainConfSettings
  - auth type: __Admin__
  - input: [UpdateAdminOnchainConfSettingsRequest](#UpdateAdminOnchainConfSettingsRequest)
  - output: [AdminOnchainConfSettings](#AdminOnchainConfSettings)

- UpdateCallbackUrl
  - auth type: __User__
  - input: [CallbackUrl](#CallbackUrl)
  - output: [CallbackUrl](#CallbackUrl)

- UpdateChannelPolicy
  - auth type: __Admin__
  - input: [UpdateChannelPolicyRequest](#UpdateChannelPolicyRequest)
  - This methods has an __empty__ __response__ body

- UpdateUserOffer
  - auth type: __User__
  - input: [OfferUpdateRequest](#OfferUpdateRequest)
  - This methods has an __empty__ __response__ body

- UseInviteLink
  - auth type: __GuestWithPub__
  - input: [UseInviteLinkRequest](#UseInviteLinkRequest)
  - This methods has an __empty__ __response__ body

- UserHealth
  - auth type: __User__
  - This methods has an __empty__ __request__ body
  - output: [UserHealthState](#UserHealthState)

- ZipMetricsStorages
  - auth type: __Metrics__
  - This methods has an __empty__ __request__ body
  - output: [ZippedMetrics](#ZippedMetrics)

# LightningPub HTTP API DEFINITION

## LightningPub Supported HTTP Auths
### These are the supported http auth types, to give different type of access to the API users

- __Admin__:
  - expected context content
    - __admin_id__: _string_

- __App__:
  - expected context content
    - __app_id__: _string_

- __Guest__:
  - expected context content

- __GuestWithPub__:
  - expected context content
    - __app_id__: _string_
    - __pub__: _string_

- __Metrics__:
  - expected context content
    - __app_id__: _string_
    - __operator_id__: _string_

- __User__:
  - expected context content
    - __app_id__: _string_
    - __app_user_id__: _string_
    - __user_id__: _string_

## LightningPub HTTP Methods
### These are the http methods the client implements to communicate with the API

- AddApp
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/app/add__
  - input: [AddAppRequest](#AddAppRequest)
  - output: [AuthApp](#AuthApp)

- AddAppInvoice
  - auth type: __App__
  - http method: __post__
  - http route: __/api/app/add/invoice__
  - input: [AddAppInvoiceRequest](#AddAppInvoiceRequest)
  - output: [NewInvoiceResponse](#NewInvoiceResponse)

- AddAppUser
  - auth type: __App__
  - http method: __post__
  - http route: __/api/app/user/add__
  - input: [AddAppUserRequest](#AddAppUserRequest)
  - output: [AppUser](#AppUser)

- AddAppUserInvoice
  - auth type: __App__
  - http method: __post__
  - http route: __/api/app/user/add/invoice__
  - input: [AddAppUserInvoiceRequest](#AddAppUserInvoiceRequest)
  - output: [NewInvoiceResponse](#NewInvoiceResponse)

- AddPeer
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/peer__
  - input: [AddPeerRequest](#AddPeerRequest)
  - This methods has an __empty__ __response__ body

- AddProduct
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/product/add__
  - input: [AddProductRequest](#AddProductRequest)
  - output: [Product](#Product)

- AddUserOffer
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/offer/add__
  - input: [OfferCreateRequest](#OfferCreateRequest)
  - output: [OfferId](#OfferId)

- AdminSendCoins
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/chain/send__
  - input: [AdminSendCoinsRequest](#AdminSendCoinsRequest)
  - output: [AdminSendCoinsResponse](#AdminSendCoinsResponse)

- AdminSendUserToUser
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/user/send/u2u__
  - input: [AdminSendUserToUserRequest](#AdminSendUserToUserRequest)
  - output: [AdminSendUserToUserResponse](#AdminSendUserToUserResponse)

- AuthApp
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/app/auth__
  - input: [AuthAppRequest](#AuthAppRequest)
  - output: [AuthApp](#AuthApp)

- AuthorizeManage
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/manage/authorize__
  - input: [ManageAuthorizationRequest](#ManageAuthorizationRequest)
  - output: [ManageAuthorization](#ManageAuthorization)

- BanDebit
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/debit/ban__
  - input: [DebitOperation](#DebitOperation)
  - This methods has an __empty__ __response__ body

- BanUser
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/user/ban__
  - input: [BanUserRequest](#BanUserRequest)
  - output: [BanUserResponse](#BanUserResponse)

- BatchUser
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/batch__
  - This methods has an __empty__ __request__ body
  - This methods has an __empty__ __response__ body

- BumpTx
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/tx/bump__
  - input: [BumpTx](#BumpTx)
  - This methods has an __empty__ __response__ body

- CloseChannel
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/channel/close__
  - input: [CloseChannelRequest](#CloseChannelRequest)
  - output: [CloseChannelResponse](#CloseChannelResponse)

- CreateOneTimeInviteLink
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/app/invite/create__
  - input: [CreateOneTimeInviteLinkRequest](#CreateOneTimeInviteLinkRequest)
  - output: [CreateOneTimeInviteLinkResponse](#CreateOneTimeInviteLinkResponse)

- DecodeInvoice
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/invoice/decode__
  - input: [DecodeInvoiceRequest](#DecodeInvoiceRequest)
  - output: [DecodeInvoiceResponse](#DecodeInvoiceResponse)

- DeleteUserOffer
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/offer/delete__
  - input: [OfferId](#OfferId)
  - This methods has an __empty__ __response__ body

- EditDebit
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/debit/edit__
  - input: [DebitAuthorizationRequest](#DebitAuthorizationRequest)
  - This methods has an __empty__ __response__ body

- EncryptionExchange
  - auth type: __Guest__
  - http method: __post__
  - http route: __/api/encryption/exchange__
  - input: [EncryptionExchangeRequest](#EncryptionExchangeRequest)
  - This methods has an __empty__ __response__ body

- EnrollAdminToken
  - auth type: __GuestWithPub__
  - http method: __post__
  - http route: __/api/guest/npub/enroll/admin__
  - input: [EnrollAdminTokenRequest](#EnrollAdminTokenRequest)
  - This methods has an __empty__ __response__ body

- EnrollMessagingToken
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/messaging/enroll__
  - input: [MessagingToken](#MessagingToken)
  - This methods has an __empty__ __response__ body

- GetAdminInvoiceSwapQuotes
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/swap/invoice/quote__
  - input: [InvoiceSwapRequest](#InvoiceSwapRequest)
  - output: [InvoiceSwapQuoteList](#InvoiceSwapQuoteList)

- GetAdminNodeSettings
  - auth type: __Admin__
  - http method: __get__
  - http route: __/api/admin/node/settings__
  - This methods has an __empty__ __request__ body
  - output: [AdminNodeSettings](#AdminNodeSettings)

- GetAdminOnchainConfSettings
  - auth type: __Admin__
  - http method: __get__
  - http route: __/api/admin/node/onchain-conf__
  - This methods has an __empty__ __request__ body
  - output: [AdminOnchainConfSettings](#AdminOnchainConfSettings)

- GetAdminTransactionSwapQuotes
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/swap/transaction/quote__
  - input: [TransactionSwapRequest](#TransactionSwapRequest)
  - output: [TransactionSwapQuoteList](#TransactionSwapQuoteList)

- GetApp
  - auth type: __App__
  - http method: __post__
  - http route: __/api/app/get__
  - This methods has an __empty__ __request__ body
  - output: [Application](#Application)

- GetAppUser
  - auth type: __App__
  - http method: __post__
  - http route: __/api/app/user/get__
  - input: [GetAppUserRequest](#GetAppUserRequest)
  - output: [AppUser](#AppUser)

- GetAppUserLNURLInfo
  - auth type: __App__
  - http method: __post__
  - http route: __/api/app/user/lnurl/pay/info__
  - input: [GetAppUserLNURLInfoRequest](#GetAppUserLNURLInfoRequest)
  - output: [LnurlPayInfoResponse](#LnurlPayInfoResponse)

- GetAppsMetrics
  - auth type: __Metrics__
  - http method: __post__
  - http route: __/api/reports/apps__
  - input: [AppsMetricsRequest](#AppsMetricsRequest)
  - output: [AppsMetrics](#AppsMetrics)

- GetAssetsAndLiabilities
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/assets/liabilities__
  - input: [AssetsAndLiabilitiesReq](#AssetsAndLiabilitiesReq)
  - output: [AssetsAndLiabilities](#AssetsAndLiabilities)

- GetAssetsAndLiabilitiesV2
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/assets/liabilities/v2__
  - input: [AssetsAndLiabilitiesReqV2](#AssetsAndLiabilitiesReqV2)
  - output: [AssetsAndLiabilitiesV2](#AssetsAndLiabilitiesV2)

- GetBundleMetrics
  - auth type: __Metrics__
  - http method: __post__
  - http route: __/api/reports/bundle__
  - input: [LatestBundleMetricReq](#LatestBundleMetricReq)
  - output: [BundleMetrics](#BundleMetrics)

- GetDebitAuthorizations
  - auth type: __User__
  - http method: __get__
  - http route: __/api/user/debit/get__
  - This methods has an __empty__ __request__ body
  - output: [DebitAuthorizations](#DebitAuthorizations)

- GetErrorStats
  - auth type: __Metrics__
  - http method: __post__
  - http route: __/api/reports/errors__
  - This methods has an __empty__ __request__ body
  - output: [ErrorStats](#ErrorStats)

- GetFailedOutgoingPayments
  - auth type: __Metrics__
  - http method: __post__
  - http route: __/api/reports/failed-outgoing-payments__
  - input: [FailedOutgoingPaymentsRequest](#FailedOutgoingPaymentsRequest)
  - output: [FailedOutgoingPayments](#FailedOutgoingPayments)

- GetHttpCreds
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/http_creds__
  - This methods has an __empty__ __request__ body
  - output: [HttpCreds](#HttpCreds)

- GetInviteLinkState
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/app/invite/get__
  - input: [GetInviteTokenStateRequest](#GetInviteTokenStateRequest)
  - output: [GetInviteTokenStateResponse](#GetInviteTokenStateResponse)

- GetLNURLChannelLink
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/lnurl_channel/url__
  - This methods has an __empty__ __request__ body
  - output: [LnurlLinkResponse](#LnurlLinkResponse)

- GetLiveDebitRequests
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/debit/sub__
  - This methods has an __empty__ __request__ body
  - output: [LiveDebitRequest](#LiveDebitRequest)

- GetLiveManageRequests
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/manage/sub__
  - This methods has an __empty__ __request__ body
  - output: [LiveManageRequest](#LiveManageRequest)

- GetLiveUserOperations
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/operations/sub__
  - This methods has an __empty__ __request__ body
  - output: [LiveUserOperation](#LiveUserOperation)

- GetLndForwardingMetrics
  - auth type: __Metrics__
  - http method: __post__
  - http route: __/api/reports/lnd/forwarding__
  - input: [LndMetricsRequest](#LndMetricsRequest)
  - output: [LndForwardingMetrics](#LndForwardingMetrics)

- GetLndMetrics
  - auth type: __Metrics__
  - http method: __post__
  - http route: __/api/reports/lnd__
  - input: [LndMetricsRequest](#LndMetricsRequest)
  - output: [LndMetrics](#LndMetrics)

- GetLnurlPayInfo
  - auth type: __Guest__
  - http method: __get__
  - http route: __/api/guest/lnurl_pay/info__
  - the request url __query__ can take the following string items:
    - k1
  - This methods has an __empty__ __request__ body
  - output: [LnurlPayInfoResponse](#LnurlPayInfoResponse)

- GetLnurlPayLink
  - auth type: __User__
  - http method: __get__
  - http route: __/api/user/lnurl_pay/link__
  - This methods has an __empty__ __request__ body
  - output: [LnurlLinkResponse](#LnurlLinkResponse)

- GetLnurlWithdrawInfo
  - auth type: __Guest__
  - http method: __get__
  - http route: __/api/guest/lnurl_withdraw/info__
  - the request url __query__ can take the following string items:
    - k1
  - This methods has an __empty__ __request__ body
  - output: [LnurlWithdrawInfoResponse](#LnurlWithdrawInfoResponse)

- GetLnurlWithdrawLink
  - auth type: __User__
  - http method: __get__
  - http route: __/api/user/lnurl_withdraw/link__
  - This methods has an __empty__ __request__ body
  - output: [LnurlLinkResponse](#LnurlLinkResponse)

- GetManageAuthorizations
  - auth type: __User__
  - http method: __get__
  - http route: __/api/user/manage/get__
  - This methods has an __empty__ __request__ body
  - output: [ManageAuthorizations](#ManageAuthorizations)

- GetMigrationUpdate
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/migrations/sub__
  - This methods has an __empty__ __request__ body
  - output: [MigrationUpdate](#MigrationUpdate)

- GetNPubLinkingState
  - auth type: __App__
  - http method: __post__
  - http route: __/api/app/user/npub/state__
  - input: [GetNPubLinking](#GetNPubLinking)
  - output: [NPubLinking](#NPubLinking)

- GetPaymentDestinations
  - auth type: __Metrics__
  - http method: __post__
  - http route: __/api/reports/payment-destinations__
  - input: [PaymentDestinationsRequest](#PaymentDestinationsRequest)
  - output: [PaymentDestinations](#PaymentDestinations)

- GetPaymentState
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/payment/state__
  - input: [GetPaymentStateRequest](#GetPaymentStateRequest)
  - output: [PaymentState](#PaymentState)

- GetProvidersDisruption
  - auth type: __Metrics__
  - http method: __post__
  - http route: __/api/metrics/providers/disruption__
  - This methods has an __empty__ __request__ body
  - output: [ProvidersDisruption](#ProvidersDisruption)

- GetSeed
  - auth type: __Admin__
  - http method: __get__
  - http route: __/api/admin/seed__
  - This methods has an __empty__ __request__ body
  - output: [LndSeed](#LndSeed)

- GetSingleBundleMetrics
  - auth type: __Metrics__
  - http method: __post__
  - http route: __/api/reports/bundle/single__
  - input: [SingleMetricReq](#SingleMetricReq)
  - output: [BundleData](#BundleData)

- GetSingleUsageMetrics
  - auth type: __Metrics__
  - http method: __post__
  - http route: __/api/reports/usage/single__
  - input: [SingleMetricReq](#SingleMetricReq)
  - output: [UsageMetricTlv](#UsageMetricTlv)

- GetTransactionSwapQuotes
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/swap/transaction/quote__
  - input: [TransactionSwapRequest](#TransactionSwapRequest)
  - output: [TransactionSwapQuoteList](#TransactionSwapQuoteList)

- GetUsageMetrics
  - auth type: __Metrics__
  - http method: __post__
  - http route: __/api/reports/usage__
  - input: [LatestUsageMetricReq](#LatestUsageMetricReq)
  - output: [UsageMetrics](#UsageMetrics)

- GetUserInfo
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/info__
  - This methods has an __empty__ __request__ body
  - output: [UserInfo](#UserInfo)

- GetUserOffer
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/offer/get__
  - input: [OfferId](#OfferId)
  - output: [OfferConfig](#OfferConfig)

- GetUserOfferInvoices
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/offer/get/invoices__
  - input: [GetUserOfferInvoicesReq](#GetUserOfferInvoicesReq)
  - output: [OfferInvoices](#OfferInvoices)

- GetUserOffers
  - auth type: __User__
  - http method: __get__
  - http route: __/api/user/offers/get__
  - This methods has an __empty__ __request__ body
  - output: [UserOffers](#UserOffers)

- GetUserOperations
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/operations__
  - input: [GetUserOperationsRequest](#GetUserOperationsRequest)
  - output: [GetUserOperationsResponse](#GetUserOperationsResponse)

- GetUserOperationsFromAdmin
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/user/operations__
  - input: [GetUserOperationsFromAdminRequest](#GetUserOperationsFromAdminRequest)
  - output: [GetUserOperationsFromAdminResponse](#GetUserOperationsFromAdminResponse)

- GetUsersAdminInfo
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/users/info__
  - input: [UsersAdminInfoRequest](#UsersAdminInfoRequest)
  - output: [UsersAdminInfo](#UsersAdminInfo)

- HandleLnurlAddress
  - auth type: __Guest__
  - http method: __get__
  - http route: __/.well-known/lnurlp/:address_name__
  - the request url __params__ are the following string items:
    - address_name
  - This methods has an __empty__ __request__ body
  - output: [LnurlPayInfoResponse](#LnurlPayInfoResponse)

- HandleLnurlPay
  - auth type: __Guest__
  - http method: __get__
  - http route: __/api/guest/lnurl_pay/handle__
  - the request url __query__ can take the following string items:
    - amount
    - k1
    - lnurl
    - nostr
  - This methods has an __empty__ __request__ body
  - output: [HandleLnurlPayResponse](#HandleLnurlPayResponse)

- HandleLnurlWithdraw
  - auth type: __Guest__
  - http method: __get__
  - http route: __/api/guest/lnurl_withdraw/handle__
  - the request url __query__ can take the following string items:
    - k1
    - pr
  - This methods has an __empty__ __request__ body
  - This methods has an __empty__ __response__ body

- Health
  - auth type: __Guest__
  - http method: __get__
  - http route: __/api/health__
  - This methods has an __empty__ __request__ body
  - This methods has an __empty__ __response__ body

- LinkNPubThroughToken
  - auth type: __GuestWithPub__
  - http method: __post__
  - http route: __/api/guest/npub/link__
  - input: [LinkNPubThroughTokenRequest](#LinkNPubThroughTokenRequest)
  - This methods has an __empty__ __response__ body

- ListAdminInvoiceSwaps
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/swap/invoice/list__
  - This methods has an __empty__ __request__ body
  - output: [InvoiceSwapsList](#InvoiceSwapsList)

- ListAdminTxSwaps
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/swap/transaction/list__
  - This methods has an __empty__ __request__ body
  - output: [TxSwapsList](#TxSwapsList)

- ListChannels
  - auth type: __Admin__
  - http method: __get__
  - http route: __/api/admin/channels__
  - This methods has an __empty__ __request__ body
  - output: [LndChannels](#LndChannels)

- ListPeers
  - auth type: __Admin__
  - http method: __get__
  - http route: __/api/admin/peers__
  - This methods has an __empty__ __request__ body
  - output: [LndPeers](#LndPeers)

- ListTxSwaps
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/swap/transaction/list__
  - This methods has an __empty__ __request__ body
  - output: [TxSwapsList](#TxSwapsList)

- ListUtxos
  - auth type: __Admin__
  - http method: __get__
  - http route: __/api/admin/utxos__
  - This methods has an __empty__ __request__ body
  - output: [LndUtxos](#LndUtxos)

- LndGetInfo
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/lnd/getinfo__
  - input: [LndGetInfoRequest](#LndGetInfoRequest)
  - output: [LndGetInfoResponse](#LndGetInfoResponse)

- NewAddress
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/chain/new__
  - input: [NewAddressRequest](#NewAddressRequest)
  - output: [NewAddressResponse](#NewAddressResponse)

- NewInvoice
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/invoice/new__
  - input: [NewInvoiceRequest](#NewInvoiceRequest)
  - output: [NewInvoiceResponse](#NewInvoiceResponse)

- NewProductInvoice
  - auth type: __User__
  - http method: __get__
  - http route: __/api/user/product/get/invoice__
  - the request url __query__ can take the following string items:
    - id
  - This methods has an __empty__ __request__ body
  - output: [NewInvoiceResponse](#NewInvoiceResponse)

- OpenChannel
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/channel/open__
  - input: [OpenChannelRequest](#OpenChannelRequest)
  - output: [OpenChannelResponse](#OpenChannelResponse)

- PayAddress
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/chain/pay__
  - input: [PayAddressRequest](#PayAddressRequest)
  - output: [PayAddressResponse](#PayAddressResponse)

- PayAdminInvoiceSwap
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/swap/invoice/pay__
  - input: [PayAdminInvoiceSwapRequest](#PayAdminInvoiceSwapRequest)
  - output: [AdminInvoiceSwapResponse](#AdminInvoiceSwapResponse)

- PayAdminTransactionSwap
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/swap/transaction/pay__
  - input: [PayAdminTransactionSwapRequest](#PayAdminTransactionSwapRequest)
  - output: [AdminTxSwapResponse](#AdminTxSwapResponse)

- PayAppUserInvoice
  - auth type: __App__
  - http method: __post__
  - http route: __/api/app/invoice/pay__
  - input: [PayAppUserInvoiceRequest](#PayAppUserInvoiceRequest)
  - output: [PayInvoiceResponse](#PayInvoiceResponse)

- PayInvoice
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/invoice/pay__
  - input: [PayInvoiceRequest](#PayInvoiceRequest)
  - output: [PayInvoiceResponse](#PayInvoiceResponse)

- PingSubProcesses
  - auth type: __Metrics__
  - http method: __post__
  - http route: __/api/metrics/ping__
  - This methods has an __empty__ __request__ body
  - This methods has an __empty__ __response__ body

- RefundAdminInvoiceSwap
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/swap/invoice/refund__
  - input: [RefundAdminInvoiceSwapRequest](#RefundAdminInvoiceSwapRequest)
  - output: [AdminInvoiceSwapResponse](#AdminInvoiceSwapResponse)

- RequestNPubLinkingToken
  - auth type: __App__
  - http method: __post__
  - http route: __/api/app/user/npub/token__
  - input: [RequestNPubLinkingTokenRequest](#RequestNPubLinkingTokenRequest)
  - output: [RequestNPubLinkingTokenResponse](#RequestNPubLinkingTokenResponse)

- ResetDebit
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/debit/reset__
  - input: [DebitOperation](#DebitOperation)
  - This methods has an __empty__ __response__ body

- ResetManage
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/manage/reset__
  - input: [ManageOperation](#ManageOperation)
  - This methods has an __empty__ __response__ body

- ResetMetricsStorages
  - auth type: __Metrics__
  - http method: __post__
  - http route: __/api/metrics/reset__
  - This methods has an __empty__ __request__ body
  - This methods has an __empty__ __response__ body

- ResetNPubLinkingToken
  - auth type: __App__
  - http method: __post__
  - http route: __/api/app/user/npub/token/reset__
  - input: [RequestNPubLinkingTokenRequest](#RequestNPubLinkingTokenRequest)
  - output: [RequestNPubLinkingTokenResponse](#RequestNPubLinkingTokenResponse)

- RespondToDebit
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/debit/finish__
  - input: [DebitResponse](#DebitResponse)
  - This methods has an __empty__ __response__ body

- SendAppUserToAppPayment
  - auth type: __App__
  - http method: __post__
  - http route: __/api/app/internal/pay__
  - input: [SendAppUserToAppPaymentRequest](#SendAppUserToAppPaymentRequest)
  - This methods has an __empty__ __response__ body

- SendAppUserToAppUserPayment
  - auth type: __App__
  - http method: __post__
  - http route: __/api/app/user/internal/pay__
  - input: [SendAppUserToAppUserPaymentRequest](#SendAppUserToAppUserPaymentRequest)
  - This methods has an __empty__ __response__ body

- SetMockAppBalance
  - auth type: __App__
  - http method: __post__
  - http route: __/api/app/mock/blance/set__
  - input: [SetMockAppBalanceRequest](#SetMockAppBalanceRequest)
  - This methods has an __empty__ __response__ body

- SetMockAppUserBalance
  - auth type: __App__
  - http method: __post__
  - http route: __/api/app/mock/user/blance/set__
  - input: [SetMockAppUserBalanceRequest](#SetMockAppUserBalanceRequest)
  - This methods has an __empty__ __response__ body

- SetMockInvoiceAsPaid
  - auth type: __Guest__
  - http method: __post__
  - http route: __/api/lnd/mock/invoice/paid__
  - input: [SetMockInvoiceAsPaidRequest](#SetMockInvoiceAsPaidRequest)
  - This methods has an __empty__ __response__ body

- SetUserInvited
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/user/invited__
  - input: [SetUserInvitedRequest](#SetUserInvitedRequest)
  - This methods has an __empty__ __response__ body

- SubToWebRtcCandidates
  - auth type: __Metrics__
  - http method: __post__
  - http route: __/api/upgrade/wrtc/candidates__
  - This methods has an __empty__ __request__ body
  - output: [WebRtcCandidate](#WebRtcCandidate)

- SubmitWebRtcMessage
  - auth type: __Metrics__
  - http method: __post__
  - http route: __/api/upgrade/wrtc__
  - input: [WebRtcMessage](#WebRtcMessage)
  - output: [WebRtcAnswer](#WebRtcAnswer)

- UpdateAdminNodeSettings
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/node/settings__
  - input: [UpdateAdminNodeSettingsRequest](#UpdateAdminNodeSettingsRequest)
  - output: [AdminNodeSettings](#AdminNodeSettings)

- UpdateAdminOnchainConfSettings
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/node/onchain-conf__
  - input: [UpdateAdminOnchainConfSettingsRequest](#UpdateAdminOnchainConfSettingsRequest)
  - output: [AdminOnchainConfSettings](#AdminOnchainConfSettings)

- UpdateCallbackUrl
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/cb/update__
  - input: [CallbackUrl](#CallbackUrl)
  - output: [CallbackUrl](#CallbackUrl)

- UpdateChannelPolicy
  - auth type: __Admin__
  - http method: __post__
  - http route: __/api/admin/channel/policy/update__
  - input: [UpdateChannelPolicyRequest](#UpdateChannelPolicyRequest)
  - This methods has an __empty__ __response__ body

- UpdateUserOffer
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/offer/update__
  - input: [OfferUpdateRequest](#OfferUpdateRequest)
  - This methods has an __empty__ __response__ body

- UseInviteLink
  - auth type: __GuestWithPub__
  - http method: __post__
  - http route: __/api/guest/invite__
  - input: [UseInviteLinkRequest](#UseInviteLinkRequest)
  - This methods has an __empty__ __response__ body

- UserHealth
  - auth type: __User__
  - http method: __post__
  - http route: __/api/user/health__
  - This methods has an __empty__ __request__ body
  - output: [UserHealthState](#UserHealthState)

- ZipMetricsStorages
  - auth type: __Metrics__
  - http method: __post__
  - http route: __/api/metrics/zip__
  - This methods has an __empty__ __request__ body
  - output: [ZippedMetrics](#ZippedMetrics)

# INPUTS AND OUTPUTS

## Messages
### The content of requests and response from the methods

### AddAppInvoiceRequest
  - __http_callback_url__: _string_
  - __invoice_req__: _[NewInvoiceRequest](#NewInvoiceRequest)_
  - __payer_identifier__: _string_

### AddAppRequest
  - __allow_user_creation__: _boolean_
  - __name__: _string_

### AddAppUserInvoiceRequest
  - __http_callback_url__: _string_
  - __invoice_req__: _[NewInvoiceRequest](#NewInvoiceRequest)_
  - __offer_string__: _string_ *this field is optional
  - __payer_data__: _[PayerData](#PayerData)_ *this field is optional
  - __payer_identifier__: _string_
  - __receiver_identifier__: _string_
  - __rejectUnauthorized__: _boolean_ *this field is optional
  - __token__: _string_ *this field is optional

### AddAppUserRequest
  - __balance__: _number_
  - __fail_if_exists__: _boolean_
  - __identifier__: _string_

### AddPeerRequest
  - __host__: _string_
  - __port__: _number_
  - __pubkey__: _string_

### AddProductRequest
  - __name__: _string_
  - __price_sats__: _number_

### AdminInvoiceSwapResponse
  - __tx_id__: _string_

### AdminNodeSettings
  - __automate_liquidity__: _boolean_
  - __automate_liquidity_env_locked__: _boolean_
  - __avatar_url__: _string_
  - __enroll_state__: _string_ *this field is optional
  - __enroll_state_env_locked__: _boolean_ *this field is optional
  - __lsp_channel_threshold__: _number_
  - __lsp_threshold_env_locked__: _boolean_
  - __node_name__: _string_
  - __node_name_env_locked__: _boolean_
  - __remote_backup__: _[RemoteBackup](#RemoteBackup)_
  - __remote_backup_env_locked__: _boolean_

### AdminOnchainConfSettings
  - __tier1_confs__: _number_
  - __tier1_confs_env_locked__: _boolean_
  - __tier1_limit_env_locked__: _boolean_
  - __tier1_limit_sats__: _number_
  - __tier2_confs__: _number_
  - __tier2_confs_env_locked__: _boolean_
  - __tier2_limit_env_locked__: _boolean_
  - __tier2_limit_sats__: _number_
  - __tier3_confs__: _number_
  - __tier3_confs_env_locked__: _boolean_

### AdminSendCoinsRequest
  - __address__: _string_
  - __amount__: _number_ *this field is optional
  - __sat_per_v_byte__: _number_ *this field is optional
  - __send_all__: _boolean_ *this field is optional

### AdminSendCoinsResponse
  - __amount__: _number_
  - __network_fee__: _number_
  - __tx_id__: _string_

### AdminSendUserToUserRequest
  - __amount__: _number_
  - __from_user_id__: _string_
  - __to_user_id__: _string_

### AdminSendUserToUserResponse
  - __amount__: _number_
  - __fees__: _number_

### AdminTxSwapResponse
  - __network_fee__: _number_
  - __tx_id__: _string_

### AppMetrics
  - __app__: _[Application](#Application)_
  - __available__: _number_
  - __fees__: _number_
  - __invoices__: _number_
  - __operation_count__: _number_ *this field is optional
  - __operations__: ARRAY of: _[UserOperation](#UserOperation)_
  - __operations_has_more__: _boolean_ *this field is optional
  - __received__: _number_
  - __spent__: _number_
  - __total_fees__: _number_
  - __users__: _[UsersInfo](#UsersInfo)_

### AppUsageMetrics
  - __app_metrics__: MAP with key: _string_ and value: _[UsageMetricTlv](#UsageMetricTlv)_

### AppUser
  - __identifier__: _string_
  - __info__: _[UserInfo](#UserInfo)_
  - __max_withdrawable__: _number_

### AppUserAdminInfo
  - __app_name__: _string_ *this field is optional
  - __app_user_id__: _string_
  - __has_callback_url__: _boolean_
  - __has_topic_id__: _boolean_
  - __invited__: _boolean_ *this field is optional
  - __npub__: _string_

### Application
  - __balance__: _number_
  - __id__: _string_
  - __name__: _string_
  - __npub__: _string_

### AppsMetrics
  - __apps__: ARRAY of: _[AppMetrics](#AppMetrics)_

### AppsMetricsRequest
  - __bounded__: _boolean_ *this field is optional
  - __from_unix__: _number_ *this field is optional
  - __include_operations__: _boolean_ *this field is optional
  - __operations_app_id__: _string_ *this field is optional
  - __operations_before_id__: _string_ *this field is optional
  - __to_unix__: _number_ *this field is optional

### AssetOperation
  - __amount__: _number_
  - __tracked__: _[TrackedOperation](#TrackedOperation)_ *this field is optional
  - __ts__: _number_

### AssetsAndLiabilities
  - __liquidity_providers__: ARRAY of: _[LiquidityAssetProvider](#LiquidityAssetProvider)_
  - __lnds__: ARRAY of: _[LndAssetProvider](#LndAssetProvider)_
  - __users_balance__: _number_

### AssetsAndLiabilitiesReq
  - __limit_invoices__: _number_ *this field is optional
  - __limit_payments__: _number_ *this field is optional
  - __limit_providers__: _number_ *this field is optional

### AssetsAndLiabilitiesReqV2
  - __liquidity_providers__: ARRAY of: _[LiquidityProviderFilter](#LiquidityProviderFilter)_
  - __lnd_providers__: ARRAY of: _[LndProviderFilter](#LndProviderFilter)_

### AssetsAndLiabilitiesV2
  - __liquidity_providers__: ARRAY of: _[LiquidityAssetProviderV2](#LiquidityAssetProviderV2)_
  - __lnds__: ARRAY of: _[LndAssetProviderV2](#LndAssetProviderV2)_
  - __users_balance__: _number_

### AuthApp
  - __app__: _[Application](#Application)_
  - __auth_token__: _string_

### AuthAppRequest
  - __allow_user_creation__: _boolean_ *this field is optional
  - __name__: _string_

### BanUserRequest
  - __user_id__: _string_

### BanUserResponse
  - __balance_sats__: _number_
  - __banned_app_users__: ARRAY of: _[BannedAppUser](#BannedAppUser)_

### BannedAppUser
  - __app_id__: _string_
  - __app_name__: _string_
  - __nostr_pub__: _string_
  - __user_identifier__: _string_

### BeaconData
  - __avatarUrl__: _string_ *this field is optional
  - __fees__: _[CumulativeFees](#CumulativeFees)_ *this field is optional
  - __name__: _string_
  - __nextRelay__: _string_ *this field is optional
  - __type__: _string_

### BumpTx
  - __output_index__: _number_
  - __sat_per_vbyte__: _number_
  - __txid__: _string_

### BundleData
  - __available_chunks__: ARRAY of: _number_
  - __base_64_data__: ARRAY of: _string_
  - __current_chunk__: _number_

### BundleMetric
  - __app_bundles__: MAP with key: _string_ and value: _[BundleData](#BundleData)_

### BundleMetrics
  - __apps__: MAP with key: _string_ and value: _[BundleMetric](#BundleMetric)_

### CallbackUrl
  - __url__: _string_

### ChannelPolicy
  - __base_fee_msat__: _number_
  - __fee_rate_ppm__: _number_
  - __max_htlc_msat__: _number_
  - __min_htlc_msat__: _number_
  - __timelock_delta__: _number_

### CloseChannelRequest
  - __force__: _boolean_
  - __funding_txid__: _string_
  - __output_index__: _number_
  - __sat_per_v_byte__: _number_

### CloseChannelResponse
  - __closing_txid__: _string_

### ClosedChannel
  - __capacity__: _number_
  - __channel_id__: _string_
  - __close_tx_timestamp__: _number_
  - __closed_height__: _number_

### ClosureMigration
  - __closes_at_unix__: _number_

### CreateOneTimeInviteLinkRequest
  - __sats__: _number_ *this field is optional

### CreateOneTimeInviteLinkResponse
  - __invitation_link__: _string_

### CumulativeFees
  - __serviceFeeBps__: _number_
  - __serviceFeeFloor__: _number_

### DebitAuthorization
  - __authorized__: _boolean_
  - __debit_id__: _string_
  - __npub__: _string_
  - __rules__: ARRAY of: _[DebitRule](#DebitRule)_

### DebitAuthorizationRequest
  - __authorize_npub__: _string_
  - __request_id__: _string_ *this field is optional
  - __rules__: ARRAY of: _[DebitRule](#DebitRule)_

### DebitAuthorizations
  - __debits__: ARRAY of: _[DebitAuthorization](#DebitAuthorization)_

### DebitExpirationRule
  - __expires_at_unix__: _number_

### DebitOperation
  - __npub__: _string_

### DebitResponse
  - __npub__: _string_
  - __request_id__: _string_
  - __response__: _[DebitResponse_response](#DebitResponse_response)_

### DebitRule
  - __rule__: _[DebitRule_rule](#DebitRule_rule)_

### DebitToAuthorize
  - __invoice__: _string_ *this field is optional
  - __rules__: ARRAY of: _[DebitRule](#DebitRule)_

### DecodeInvoiceRequest
  - __invoice__: _string_

### DecodeInvoiceResponse
  - __amount__: _number_

### Empty

### EncryptionExchangeRequest
  - __deviceId__: _string_
  - __publicKey__: _string_

### EnrollAdminTokenRequest
  - __admin_token__: _string_

### ErrorStat
  - __errors__: _number_
  - __from_unix__: _number_
  - __total__: _number_

### ErrorStats
  - __past10m__: _[ErrorStat](#ErrorStat)_
  - __past1h__: _[ErrorStat](#ErrorStat)_
  - __past1m__: _[ErrorStat](#ErrorStat)_
  - __past24h__: _[ErrorStat](#ErrorStat)_
  - __past6h__: _[ErrorStat](#ErrorStat)_

### FailedOutgoingPayment
  - __amount_sats__: _number_
  - __app_id__: _string_ *this field is optional
  - __dest_pubkey__: _string_
  - __failed_at_unix__: _number_
  - __failure_reason__: _string_
  - __invoice__: _string_
  - __liquidity_provider__: _string_ *this field is optional
  - __operator_reason__: _string_
  - __serial_id__: _number_
  - __user_id__: _string_

### FailedOutgoingPaymentReasonCount
  - __count__: _number_
  - __failure_reason__: _string_
  - __operator_reason__: _string_

### FailedOutgoingPayments
  - __payments__: ARRAY of: _[FailedOutgoingPayment](#FailedOutgoingPayment)_
  - __reason_counts__: ARRAY of: _[FailedOutgoingPaymentReasonCount](#FailedOutgoingPaymentReasonCount)_

### FailedOutgoingPaymentsRequest
  - __from_serial_id__: _number_ *this field is optional
  - __from_unix__: _number_ *this field is optional
  - __take__: _number_ *this field is optional
  - __to_unix__: _number_ *this field is optional

### FrequencyRule
  - __amount__: _number_
  - __interval__: _[IntervalType](#IntervalType)_
  - __number_of_intervals__: _number_

### GetAppUserLNURLInfoRequest
  - __base_url_override__: _string_
  - __user_identifier__: _string_

### GetAppUserRequest
  - __user_identifier__: _string_

### GetInviteTokenStateRequest
  - __invite_token__: _string_

### GetInviteTokenStateResponse
  - __used__: _boolean_

### GetNPubLinking
  - __user_identifier__: _string_

### GetPaymentStateRequest
  - __invoice__: _string_

### GetProductBuyLinkResponse
  - __link__: _string_

### GetUserOfferInvoicesReq
  - __include_unpaid__: _boolean_
  - __offer_id__: _string_

### GetUserOperationsFromAdminRequest
  - __before_operation_id__: _string_ *this field is optional
  - __before_ts__: _number_ *this field is optional
  - __max_size__: _number_ *this field is optional
  - __user_id__: _string_

### GetUserOperationsFromAdminResponse
  - __has_more__: _boolean_
  - __operations__: ARRAY of: _[UserOperation](#UserOperation)_
  - __user_id__: _string_

### GetUserOperationsRequest
  - __latestIncomingInvoice__: _[OperationsCursor](#OperationsCursor)_
  - __latestIncomingTx__: _[OperationsCursor](#OperationsCursor)_
  - __latestIncomingUserToUserPayment__: _[OperationsCursor](#OperationsCursor)_
  - __latestOutgoingInvoice__: _[OperationsCursor](#OperationsCursor)_
  - __latestOutgoingTx__: _[OperationsCursor](#OperationsCursor)_
  - __latestOutgoingUserToUserPayment__: _[OperationsCursor](#OperationsCursor)_
  - __max_size__: _number_
  - __user_id__: _string_ *this field is optional

### GetUserOperationsResponse
  - __latestIncomingInvoiceOperations__: _[UserOperations](#UserOperations)_
  - __latestIncomingTxOperations__: _[UserOperations](#UserOperations)_
  - __latestIncomingUserToUserPayemnts__: _[UserOperations](#UserOperations)_
  - __latestOutgoingInvoiceOperations__: _[UserOperations](#UserOperations)_
  - __latestOutgoingTxOperations__: _[UserOperations](#UserOperations)_
  - __latestOutgoingUserToUserPayemnts__: _[UserOperations](#UserOperations)_
  - __user_id__: _string_ *this field is optional

### GraphPoint
  - __x__: _number_
  - __y__: _number_

### HandleLnurlPayResponse
  - __pr__: _string_
  - __routes__: ARRAY of: _[Empty](#Empty)_

### HttpCreds
  - __token__: _string_
  - __url__: _string_

### InvoiceSwapOperation
  - __completed_at_unix__: _number_ *this field is optional
  - __failure_reason__: _string_ *this field is optional
  - __operation_payment__: _[UserOperation](#UserOperation)_ *this field is optional
  - __quote__: _[InvoiceSwapQuote](#InvoiceSwapQuote)_
  - __refund_address__: _string_ *this field is optional
  - __refund_at_unix__: _number_ *this field is optional
  - __refund_confirmations__: _number_ *this field is optional
  - __refund_tx_id__: _string_ *this field is optional

### InvoiceSwapQuote
  - __address__: _string_
  - __chain_fee_sats__: _number_
  - __expires_at_block_height__: _number_
  - __invoice__: _string_
  - __invoice_amount_sats__: _number_
  - __paid_at_unix__: _number_
  - __sat_per_v_byte__: _number_
  - __service_fee_sats__: _number_
  - __service_url__: _string_
  - __swap_fee_sats__: _number_
  - __swap_operation_id__: _string_
  - __transaction_amount_sats__: _number_
  - __tx_id__: _string_

### InvoiceSwapQuoteList
  - __quotes__: ARRAY of: _[InvoiceSwapQuote](#InvoiceSwapQuote)_

### InvoiceSwapRequest
  - __amount_sats__: _number_
  - __fees_req__: _[TxFeesReq](#TxFeesReq)_ *this field is optional

### InvoiceSwapsList
  - __current_block_height__: _number_
  - __swaps__: ARRAY of: _[InvoiceSwapOperation](#InvoiceSwapOperation)_

### LatestBundleMetricReq
  - __limit__: _number_ *this field is optional

### LatestUsageMetricReq
  - __limit__: _number_ *this field is optional

### LinkNPubThroughTokenRequest
  - __token__: _string_

### LiquidityAssetOperationsPage
  - __has_more__: _boolean_
  - __next_cursor__: _[OperationsCursor](#OperationsCursor)_ *this field is optional
  - __operations__: ARRAY of: _[AssetOperation](#AssetOperation)_
  - __timeout__: _boolean_

### LiquidityAssetProvider
  - __pubkey__: _string_
  - __tracked__: _[TrackedLiquidityProvider](#TrackedLiquidityProvider)_ *this field is optional

### LiquidityAssetProviderV2
  - __pubkey__: _string_
  - __tracked__: _[TrackedLiquidityProviderV2](#TrackedLiquidityProviderV2)_ *this field is optional

### LiquidityProviderFilter
  - __latestIncomingInvoice__: _[OperationsCursor](#OperationsCursor)_ *this field is optional
  - __latestOutgoingInvoice__: _[OperationsCursor](#OperationsCursor)_ *this field is optional
  - __limit__: _number_ *this field is optional
  - __pubkey__: _string_

### LiveDebitRequest
  - __debit__: _[LiveDebitRequest_debit](#LiveDebitRequest_debit)_
  - __k1__: _string_ *this field is optional
  - __npub__: _string_
  - __request_id__: _string_

### LiveManageRequest
  - __npub__: _string_
  - __request_id__: _string_

### LiveUserOperation
  - __latest_balance__: _number_
  - __operation__: _[UserOperation](#UserOperation)_

### LndAssetOperationsPage
  - __has_more__: _boolean_
  - __next_index_offset__: _number_ *this field is optional
  - __operations__: ARRAY of: _[AssetOperation](#AssetOperation)_
  - __start_height__: _number_ *this field is optional

### LndAssetProvider
  - __pubkey__: _string_
  - __tracked__: _[TrackedLndProvider](#TrackedLndProvider)_ *this field is optional

### LndAssetProviderV2
  - __pubkey__: _string_
  - __tracked__: _[TrackedLndProviderV2](#TrackedLndProviderV2)_ *this field is optional

### LndChannels
  - __open_channels__: ARRAY of: _[OpenChannel](#OpenChannel)_

### LndForwardingEvent
  - __amt_in__: _number_
  - __amt_out__: _number_
  - __at_unix__: _number_
  - __chan_id_in__: _string_
  - __chan_id_out__: _string_
  - __fee__: _number_

### LndForwardingMetrics
  - __events__: ARRAY of: _[LndForwardingEvent](#LndForwardingEvent)_
  - __total_fees__: _number_

### LndGetInfoRequest
  - __nodeId__: _number_

### LndGetInfoResponse
  - __alias__: _string_
  - __synced_to_chain__: _boolean_
  - __synced_to_graph__: _boolean_
  - __watchdog_barking__: _boolean_

### LndMetrics
  - __nodes__: ARRAY of: _[LndNodeMetrics](#LndNodeMetrics)_

### LndMetricsRequest
  - __from_unix__: _number_ *this field is optional
  - __to_unix__: _number_ *this field is optional

### LndNodeMetrics
  - __chain_balance__: ARRAY of: _[GraphPoint](#GraphPoint)_
  - __channel_balance__: ARRAY of: _[GraphPoint](#GraphPoint)_
  - __closed_channels__: ARRAY of: _[ClosedChannel](#ClosedChannel)_
  - __closing_channels__: _number_
  - __external_balance__: ARRAY of: _[GraphPoint](#GraphPoint)_
  - __forwarding_events__: _number_
  - __forwarding_fees__: _number_
  - __offline_channels__: _number_
  - __online_channels__: _number_
  - __open_channels__: ARRAY of: _[OpenChannel](#OpenChannel)_
  - __pending_channels__: _number_
  - __root_ops__: ARRAY of: _[RootOperation](#RootOperation)_

### LndPeer
  - __address__: _string_
  - __alias__: _string_
  - __has_channel__: _boolean_
  - __inbound__: _boolean_
  - __pubkey__: _string_
  - __sats_recv__: _number_
  - __sats_sent__: _number_

### LndPeers
  - __peers__: ARRAY of: _[LndPeer](#LndPeer)_

### LndProviderFilter
  - __invoice_index_offset__: _number_ *this field is optional
  - __limit_invoices__: _number_ *this field is optional
  - __limit_payments__: _number_ *this field is optional
  - __limit_transactions__: _number_ *this field is optional
  - __payment_index_offset__: _number_ *this field is optional
  - __pubkey__: _string_
  - __tx_index_offset__: _number_ *this field is optional
  - __tx_start_height__: _number_ *this field is optional

### LndSeed
  - __seed__: ARRAY of: _string_

### LndUtxo
  - __address__: _string_
  - __amount_sat__: _number_
  - __confirmations__: _number_
  - __is_change__: _boolean_ *this field is optional
  - __origin__: _[UtxoOrigin](#UtxoOrigin)_ *this field is optional
  - __output_index__: _number_
  - __txid__: _string_

### LndUtxos
  - __utxos__: ARRAY of: _[LndUtxo](#LndUtxo)_

### LnurlLinkResponse
  - __k1__: _string_
  - __lnurl__: _string_

### LnurlPayInfoResponse
  - __allowsNostr__: _boolean_
  - __callback__: _string_
  - __maxSendable__: _number_
  - __metadata__: _string_
  - __minSendable__: _number_
  - __nostrPubkey__: _string_
  - __tag__: _string_

### LnurlWithdrawInfoResponse
  - __balanceCheck__: _string_
  - __callback__: _string_
  - __defaultDescription__: _string_
  - __k1__: _string_
  - __maxWithdrawable__: _number_
  - __minWithdrawable__: _number_
  - __payLink__: _string_
  - __tag__: _string_

### ManageAuthorization
  - __authorized__: _boolean_
  - __manage_id__: _string_
  - __npub__: _string_

### ManageAuthorizationRequest
  - __authorize_npub__: _string_
  - __ban__: _boolean_
  - __request_id__: _string_ *this field is optional

### ManageAuthorizations
  - __manages__: ARRAY of: _[ManageAuthorization](#ManageAuthorization)_

### ManageOperation
  - __npub__: _string_

### MessagingToken
  - __device_id__: _string_
  - __firebase_messaging_token__: _string_

### MetricsFile

### MigrationUpdate
  - __closure__: _[ClosureMigration](#ClosureMigration)_ *this field is optional
  - __relays__: _[RelaysMigration](#RelaysMigration)_ *this field is optional

### NPubLinking
  - __state__: _[NPubLinking_state](#NPubLinking_state)_

### NewAddressRequest
  - __addressType__: _[AddressType](#AddressType)_

### NewAddressResponse
  - __address__: _string_

### NewInvoiceRequest
  - __amountSats__: _number_
  - __blind__: _boolean_ *this field is optional
  - __expiry__: _number_ *this field is optional
  - __memo__: _string_
  - __zap__: _string_ *this field is optional

### NewInvoiceResponse
  - __invoice__: _string_

### OfferConfig
  - __blind__: _boolean_ *this field is optional
  - __callback_url__: _string_
  - __createdAtUnix__: _number_
  - __default_offer__: _boolean_
  - __label__: _string_
  - __noffer__: _string_
  - __offer_id__: _string_
  - __payer_data__: ARRAY of: _string_
  - __price_sats__: _number_
  - __rejectUnauthorized__: _boolean_
  - __token__: _string_
  - __updatedAtUnix__: _number_

### OfferCreateRequest
  - __blind__: _boolean_ *this field is optional
  - __callback_url__: _string_
  - __label__: _string_
  - __payer_data__: ARRAY of: _string_
  - __price_sats__: _number_
  - __rejectUnauthorized__: _boolean_
  - __token__: _string_

### OfferId
  - __offer_id__: _string_

### OfferInvoice
  - __amount__: _number_
  - __data__: MAP with key: _string_ and value: _string_
  - __invoice__: _string_
  - __offer_id__: _string_
  - __paid_at_unix__: _number_

### OfferInvoices
  - __invoices__: ARRAY of: _[OfferInvoice](#OfferInvoice)_

### OfferUpdateRequest
  - __blind__: _boolean_ *this field is optional
  - __callback_url__: _string_
  - __label__: _string_
  - __offer_id__: _string_
  - __payer_data__: ARRAY of: _string_
  - __price_sats__: _number_
  - __rejectUnauthorized__: _boolean_
  - __token__: _string_

### OpenChannel
  - __active__: _boolean_
  - __capacity__: _number_
  - __channel_id__: _string_
  - __channel_point__: _string_
  - __inactive_since_unix__: _number_
  - __label__: _string_
  - __lifetime__: _number_
  - __local_balance__: _number_
  - __policy__: _[ChannelPolicy](#ChannelPolicy)_ *this field is optional
  - __remote_balance__: _number_

### OpenChannelRequest
  - __close_address__: _string_ *this field is optional
  - __local_funding_amount__: _number_
  - __node_pubkey__: _string_
  - __push_sat__: _number_ *this field is optional
  - __sat_per_v_byte__: _number_

### OpenChannelResponse
  - __channel_id__: _string_

### OperationsCursor
  - __id__: _number_
  - __ts__: _number_

### PayAddressRequest
  - __address__: _string_
  - __amountSats__: _number_
  - __satsPerVByte__: _number_
  - __swap_operation_id__: _string_ *this field is optional

### PayAddressResponse
  - __network_fee__: _number_
  - __operation_id__: _string_
  - __service_fee__: _number_
  - __txId__: _string_

### PayAdminInvoiceSwapRequest
  - __no_claim__: _boolean_ *this field is optional
  - __sat_per_v_byte__: _number_ *this field is optional
  - __swap_operation_id__: _string_
  - __utxo_selection__: _[UtxoSelection](#UtxoSelection)_ *this field is optional

### PayAdminTransactionSwapRequest
  - __address__: _string_
  - __swap_operation_id__: _string_

### PayAppUserInvoiceRequest
  - __amount__: _number_
  - __debit_npub__: _string_ *this field is optional
  - __expected_fees__: _[CumulativeFees](#CumulativeFees)_ *this field is optional
  - __invoice__: _string_
  - __user_identifier__: _string_

### PayInvoiceRequest
  - __amount__: _number_
  - __debit_npub__: _string_ *this field is optional
  - __expected_fees__: _[CumulativeFees](#CumulativeFees)_ *this field is optional
  - __invoice__: _string_

### PayInvoiceResponse
  - __amount_paid__: _number_
  - __latest_balance__: _number_
  - __network_fee__: _number_
  - __operation_id__: _string_
  - __preimage__: _string_
  - __service_fee__: _number_

### PayerData
  - __data__: MAP with key: _string_ and value: _string_

### PaymentDestination
  - __alias__: _string_ *this field is optional
  - __count__: _number_
  - __pubkey__: _string_
  - __volume_sats__: _number_

### PaymentDestinations
  - __destinations__: ARRAY of: _[PaymentDestination](#PaymentDestination)_

### PaymentDestinationsRequest
  - __from_unix__: _number_ *this field is optional
  - __to_unix__: _number_ *this field is optional

### PaymentState
  - __amount__: _number_
  - __internal__: _boolean_
  - __network_fee__: _number_
  - __operation_id__: _string_
  - __paid_at_unix__: _number_
  - __service_fee__: _number_

### Product
  - __id__: _string_
  - __name__: _string_
  - __noffer__: _string_
  - __price_sats__: _number_

### ProviderDisruption
  - __provider_pubkey__: _string_
  - __provider_type__: _string_
  - __since_unix__: _number_

### ProvidersDisruption
  - __disruptions__: ARRAY of: _[ProviderDisruption](#ProviderDisruption)_

### PushNotificationEnvelope
  - __app_npub_hex__: _string_
  - __encrypted_payload__: _string_
  - __topic_id__: _string_

### PushNotificationPayload
  - __data__: _[PushNotificationPayload_data](#PushNotificationPayload_data)_

### RefundAdminInvoiceSwapRequest
  - __sat_per_v_byte__: _number_
  - __swap_operation_id__: _string_

### RelaysMigration
  - __relays__: ARRAY of: _string_

### RemoteBackup
  - __enabled__: _boolean_
  - __host__: _string_
  - __host_fingerprint__: _string_
  - __pass__: _string_
  - __port__: _number_
  - __user__: _string_

### RequestNPubLinkingTokenRequest
  - __user_identifier__: _string_

### RequestNPubLinkingTokenResponse
  - __token__: _string_

### RootOperation
  - __amount__: _number_
  - __created_at_unix__: _number_
  - __op_id__: _string_
  - __op_type__: _[OperationType](#OperationType)_

### RoutingEvent
  - __event_type__: _string_
  - __failure_string__: _string_
  - __forward_fail_event__: _boolean_
  - __incoming_amt_msat__: _number_
  - __incoming_channel_id__: _number_
  - __incoming_htlc_id__: _number_
  - __offchain__: _boolean_
  - __outgoing_amt_msat__: _number_
  - __outgoing_channel_id__: _number_
  - __outgoing_htlc_id__: _number_
  - __settled__: _boolean_
  - __timestamp_ns__: _number_

### SendAppUserToAppPaymentRequest
  - __amount__: _number_
  - __from_user_identifier__: _string_

### SendAppUserToAppUserPaymentRequest
  - __amount__: _number_
  - __from_user_identifier__: _string_
  - __to_user_identifier__: _string_

### SetMockAppBalanceRequest
  - __amount__: _number_

### SetMockAppUserBalanceRequest
  - __amount__: _number_
  - __user_identifier__: _string_

### SetMockInvoiceAsPaidRequest
  - __amount__: _number_
  - __invoice__: _string_

### SetUserInvitedRequest
  - __invited__: _boolean_
  - __user_id__: _string_

### SingleMetricReq
  - __app_id__: _string_
  - __metric_type__: _[SingleMetricType](#SingleMetricType)_
  - __metrics_name__: _string_
  - __page__: _number_
  - __request_id__: _number_ *this field is optional

### TrackedLiquidityProvider
  - __balance__: _number_
  - __invoices__: ARRAY of: _[AssetOperation](#AssetOperation)_
  - __payments__: ARRAY of: _[AssetOperation](#AssetOperation)_

### TrackedLiquidityProviderV2
  - __balance__: _number_
  - __invoices__: _[LiquidityAssetOperationsPage](#LiquidityAssetOperationsPage)_
  - __payments__: _[LiquidityAssetOperationsPage](#LiquidityAssetOperationsPage)_

### TrackedLndProvider
  - __channels_balance__: _number_
  - __confirmed_balance__: _number_
  - __incoming_tx__: ARRAY of: _[AssetOperation](#AssetOperation)_
  - __invoices__: ARRAY of: _[AssetOperation](#AssetOperation)_
  - __outgoing_tx__: ARRAY of: _[AssetOperation](#AssetOperation)_
  - __payments__: ARRAY of: _[AssetOperation](#AssetOperation)_
  - __unconfirmed_balance__: _number_

### TrackedLndProviderV2
  - __channels_balance__: _number_
  - __confirmed_balance__: _number_
  - __incoming_tx__: _[LndAssetOperationsPage](#LndAssetOperationsPage)_
  - __invoices__: _[LndAssetOperationsPage](#LndAssetOperationsPage)_
  - __outgoing_tx__: _[LndAssetOperationsPage](#LndAssetOperationsPage)_
  - __payments__: _[LndAssetOperationsPage](#LndAssetOperationsPage)_
  - __unconfirmed_balance__: _number_

### TrackedOperation
  - __amount__: _number_
  - __ts__: _number_
  - __type__: _[TrackedOperationType](#TrackedOperationType)_
  - __user_id__: _string_ *this field is optional

### TransactionSwapQuote
  - __chain_fee_sats__: _number_
  - __completed_at_unix__: _number_
  - __expires_at_block_height__: _number_
  - __invoice_amount_sats__: _number_
  - __paid_at_unix__: _number_
  - __service_fee_sats__: _number_
  - __service_url__: _string_
  - __swap_fee_sats__: _number_
  - __swap_operation_id__: _string_
  - __transaction_amount_sats__: _number_

### TransactionSwapQuoteList
  - __quotes__: ARRAY of: _[TransactionSwapQuote](#TransactionSwapQuote)_

### TransactionSwapRequest
  - __transaction_amount_sats__: _number_

### TxFeesReq
  - __fees__: _[TxFeesReq_fees](#TxFeesReq_fees)_

### TxSwapOperation
  - __address_paid__: _string_ *this field is optional
  - __failure_reason__: _string_ *this field is optional
  - __operation_payment__: _[UserOperation](#UserOperation)_ *this field is optional
  - __quote__: _[TransactionSwapQuote](#TransactionSwapQuote)_
  - __tx_id__: _string_ *this field is optional

### TxSwapsList
  - __swaps__: ARRAY of: _[TxSwapOperation](#TxSwapOperation)_

### UpdateAdminNodeSettingsRequest
  - __automate_liquidity__: _boolean_
  - __avatar_url__: _string_
  - __enroll_state__: _string_ *this field is optional
  - __lsp_channel_threshold__: _number_
  - __node_name__: _string_
  - __remote_backup__: _[RemoteBackup](#RemoteBackup)_

### UpdateAdminOnchainConfSettingsRequest
  - __tier1_confs__: _number_
  - __tier1_limit_sats__: _number_
  - __tier2_confs__: _number_
  - __tier2_limit_sats__: _number_
  - __tier3_confs__: _number_

### UpdateChannelPolicyRequest
  - __policy__: _[ChannelPolicy](#ChannelPolicy)_
  - __update__: _[UpdateChannelPolicyRequest_update](#UpdateChannelPolicyRequest_update)_

### UsageMetric
  - __app_id__: _string_ *this field is optional
  - __auth_in_nano__: _number_
  - __batch__: _boolean_
  - __batch_size__: _number_
  - __handle_in_nano__: _number_
  - __nostr__: _boolean_
  - __parsed_in_nano__: _number_
  - __processed_at_ms__: _number_
  - __rpc_name__: _string_
  - __success__: _boolean_
  - __validate_in_nano__: _number_

### UsageMetricTlv
  - __available_chunks__: ARRAY of: _number_
  - __base_64_tlvs__: ARRAY of: _string_
  - __current_chunk__: _number_

### UsageMetrics
  - __apps__: MAP with key: _string_ and value: _[AppUsageMetrics](#AppUsageMetrics)_

### UseInviteLinkRequest
  - __invite_token__: _string_

### UserAdminInfo
  - __app_users__: ARRAY of: _[AppUserAdminInfo](#AppUserAdminInfo)_
  - __balance__: _number_
  - __last_seen_at_unix__: _number_ *this field is optional
  - __locked__: _boolean_
  - __owner_of_app_id__: _string_ *this field is optional
  - __user_id__: _string_

### UserHealthState
  - __downtime_reason__: _string_

### UserInfo
  - __balance__: _number_
  - __bridge_url__: _string_
  - __callback_url__: _string_
  - __can_receive_lightning__: _boolean_ *this field is optional
  - __max_withdrawable__: _number_
  - __ndebit__: _string_
  - __network_max_fee_bps__: _number_
  - __network_max_fee_fixed__: _number_
  - __nmanage__: _string_
  - __noffer__: _string_
  - __receive_disabled__: _boolean_ *this field is optional
  - __service_fee_bps__: _number_
  - __topic_id__: _string_
  - __userId__: _string_
  - __user_identifier__: _string_

### UserOffers
  - __offers__: ARRAY of: _[OfferConfig](#OfferConfig)_

### UserOperation
  - __amount__: _number_
  - __confirmed__: _boolean_
  - __identifier__: _string_
  - __inbound__: _boolean_
  - __internal__: _boolean_
  - __network_fee__: _number_
  - __operationId__: _string_
  - __paidAtUnix__: _number_
  - __service_fee__: _number_
  - __tx_hash__: _string_
  - __type__: _[UserOperationType](#UserOperationType)_

### UserOperations
  - __fromIndex__: _[OperationsCursor](#OperationsCursor)_
  - __operations__: ARRAY of: _[UserOperation](#UserOperation)_
  - __toIndex__: _[OperationsCursor](#OperationsCursor)_

### UsersAdminInfo
  - __total__: _number_
  - __users__: ARRAY of: _[UserAdminInfo](#UserAdminInfo)_

### UsersAdminInfoRequest
  - __skip__: _number_ *this field is optional
  - __sort_by__: _[UsersAdminSortBy](#UsersAdminSortBy)_ *this field is optional
  - __sort_dir__: _[SortDirection](#SortDirection)_ *this field is optional
  - __take__: _number_ *this field is optional

### UsersInfo
  - __always_been_inactive__: _number_
  - __balance_avg__: _number_
  - __balance_median__: _number_
  - __negative_balance__: _number_
  - __no_balance__: _number_
  - __total__: _number_

### UtxoOutpoint
  - __output_index__: _number_
  - __txid__: _string_

### UtxoSelection
  - __outpoints__: ARRAY of: _[UtxoOutpoint](#UtxoOutpoint)_

### WebRtcAnswer
  - __answer__: _string_ *this field is optional

### WebRtcCandidate
  - __candidate__: _string_

### WebRtcMessage
  - __message__: _[WebRtcMessage_message](#WebRtcMessage_message)_

### ZippedMetrics
  - __path__: _string_
## Enums
### The enumerators used in the messages

### AddressType
  - __NESTED_PUBKEY_HASH__
  - __TAPROOT_PUBKEY__
  - __WITNESS_PUBKEY_HASH__

### IntervalType
  - __DAY__
  - __MONTH__
  - __WEEK__

### OperationType
  - __CHAIN_OP__
  - __INVOICE_OP__

### SingleMetricType
  - __BUNDLE_METRIC__
  - __USAGE_METRIC__

### SortDirection
  - __ASC__
  - __DESC__

### TrackedOperationType
  - __ROOT__
  - __USER__

### UserOperationType
  - __INCOMING_INVOICE__
  - __INCOMING_TX__
  - __INCOMING_USER_TO_USER__
  - __OUTGOING_INVOICE__
  - __OUTGOING_TX__
  - __OUTGOING_USER_TO_USER__

### UsersAdminSortBy
  - __BALANCE__
  - __LAST_SEEN__
  - __UPDATED_AT__
  - __USER_ID__

### UtxoOrigin
  - __CHANNEL__
  - __MIXED__
  - __UNKNOWN__
  - __USER_DEPOSIT__
