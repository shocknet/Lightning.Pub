import { Channel, ChannelEventUpdate } from "../../../proto/lnd/lightning"
import { HtlcEvent } from "../../../proto/lnd/router"

export type TxOutput = {
    hash: string
    index: number
}
export type ChannelBalance = {
    channelId: string;
    localBalanceSats: number;
    remoteBalanceSats: number;
    active: boolean;
    commitFeeSats?: number;
    initiator?: boolean;
    htlcs: { incoming: boolean, amount: number }[]
}
export type BalanceInfo = {
    confirmedBalance: number;
    unconfirmedBalance: number;
    totalBalance: number;
    channelsBalance: ChannelBalance[];
    /** Sum of local balances plus initiator commit fees still owned in open channels. */
    totalChannelsBalance: number;
}

export type UnlockLndCb = () => Promise<'created' | 'unlocked' | 'noaction'>
export type AddressPaidCb = (txOutput: TxOutput, address: string, amount: number, used: 'lnd' | 'provider' | 'internal', broadcastHeight?: number) => Promise<void>
export type InvoicePaidCb = (paymentRequest: string, amount: number, used: 'lnd' | 'provider' | 'internal', preimage?: string) => Promise<void>
export type NewBlockCb = (height: number, skipMetrics?: boolean) => Promise<void>
export type HtlcCb = (event: HtlcEvent) => void
export type ChannelEventCb = (event: ChannelEventUpdate, channels: Channel[]) => void
export type NewAddressCb = (address: string, total: number) => void

export type NodeInfo = {
    alias: string
    syncedToChain: boolean
    syncedToGraph: boolean
    blockHeight: number
    blockHash: string
    identityPubkey: string
    uris: string[]
}
export type Invoice = {
    payRequest: string
    providerPubkey?: string
}
export type DecodedInvoice = {
    numSatoshis: number
    paymentHash: string
    destination: string
}
export type PaidInvoice = {
    feeSat: number
    valueSat: number
    paymentPreimage: string
    providerPubkey?: string
}



