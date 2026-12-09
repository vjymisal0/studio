import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { pushContentType, pushSetting, type PushChangeReport } from './site';

type Setting = z.infer< typeof pushSetting >;
type ContentType = z.infer< typeof pushContentType >;
type Snapshot = Awaited< ReturnType< typeof readPushSnapshot > >;

const PAGE_SIZE = 100;
const MAX_PAGES = 5;
const POST_FIELDS =
	'id,slug,status,date_gmt,title.raw,content.raw,excerpt.raw,author,featured_media,comment_status,ping_status,template';
const POST_STATUSES = 'publish,future,draft,pending,private';
const TERM_FIELDS = 'id,name,description,slug,parent';
const CONTENT = {
	posts: { _fields: POST_FIELDS + ',categories,tags,format,sticky', status: POST_STATUSES },
	pages: { _fields: POST_FIELDS + ',parent,menu_order', status: POST_STATUSES },
	categories: { _fields: TERM_FIELDS },
	tags: { _fields: TERM_FIELDS },
	media: {
		_fields:
			'id,slug,status,date_gmt,title.raw,author,caption.raw,description.raw,alt_text,mime_type,post,media_details.file',
		status: 'inherit,private,publish',
	},
};
const settingsSchema = z.object( {
	title: z.string().optional().catch( undefined ),
	description: z.string().optional().catch( undefined ),
	default_comment_status: z.enum( [ 'open', 'closed' ] ).optional().catch( undefined ),
} );
const themeSchema = z.tuple( [ z.object( { stylesheet: z.string() } ) ] );
const pluginsSchema = z.array( z.object( { plugin: z.string() } ) );
const recordsSchema = z.array( z.object( { id: z.number().int().positive() } ).passthrough() );

export async function readPushSnapshot(
	token: string,
	siteId: number,
	includeContent: boolean,
	signal?: AbortSignal
) {
	const timeout = AbortSignal.timeout( 10_000 );
	const requestSignal = signal ? AbortSignal.any( [ signal, timeout ] ) : timeout;
	async function read( route: string, params: Record< string, string > ) {
		const url = new URL( `https://public-api.wordpress.com/wp/v2/sites/${ siteId }/${ route }` );
		url.search = new URLSearchParams( params ).toString();
		const response = await fetch( url, {
			headers: { Authorization: `Bearer ${ token }` },
			redirect: 'error',
			signal: requestSignal,
		} );
		if ( ! response.ok ) {
			throw new Error( `Cannot read ${ route }: HTTP ${ response.status }` );
		}
		return response;
	}

	// Keep missing data local to each endpoint so one inaccessible resource cannot hide the rest.
	const [ settings, theme, plugins, content ] = await Promise.all( [
		read( 'settings', { _fields: 'title,description,default_comment_status' } )
			.then( ( response ) => response.json() )
			.then( ( data ) => settingsSchema.parse( data ) )
			.catch( () => undefined ),
		read( 'themes', { status: 'active', _fields: 'stylesheet' } )
			.then( ( response ) => response.json() )
			.then( ( data ) => themeSchema.parse( data )[ 0 ].stylesheet )
			.catch( () => undefined ),
		read( 'plugins', { status: 'active', _fields: 'plugin' } )
			.then( ( response ) => response.json() )
			.then( ( data ) =>
				pluginsSchema
					.parse( data )
					.map( ( { plugin } ) => plugin )
					.sort()
			)
			.catch( () => undefined ),
		includeContent
			? Promise.all(
					pushContentType.options.map( async ( type ) => ( {
						type,
						items: await readCollection( type, read ).catch( () => undefined ),
					} ) )
			  )
			: undefined,
	] );
	const options: Record< Setting, string | string[] | undefined > = {
		title: settings?.title,
		tagline: settings?.description,
		theme,
		plugins,
		comments: settings?.default_comment_status,
	};
	return { options, content };
}

async function readCollection(
	type: ContentType,
	read: ( route: string, params: Record< string, string > ) => Promise< Response >
) {
	const items = new Map< number, z.infer< typeof recordsSchema >[ number ] >();
	let expectedTotal: number | undefined;
	for ( let page = 1; page <= MAX_PAGES; page++ ) {
		const response = await read( type, {
			...CONTENT[ type ],
			context: 'edit',
			orderby: 'id',
			order: 'asc',
			per_page: String( PAGE_SIZE ),
			page: String( page ),
		} );
		const totalHeader = response.headers.get( 'x-wp-total' );
		const total =
			totalHeader !== null && /^\d+$/.test( totalHeader ) ? Number( totalHeader ) : null;
		if (
			total === null ||
			total > PAGE_SIZE * MAX_PAGES ||
			( expectedTotal !== undefined && total !== expectedTotal )
		) {
			return undefined;
		}
		expectedTotal = total;
		const records = recordsSchema.parse( await response.json() );
		for ( const record of records ) {
			if ( items.has( record.id ) ) return undefined;
			items.set( record.id, record );
		}
		if ( items.size >= total ) {
			return items.size === total ? items : undefined;
		}
		if ( records.length < PAGE_SIZE ) return undefined;
	}
}

export function comparePushSnapshots( before: Snapshot, after: Snapshot ): PushChangeReport {
	const settings: PushChangeReport[ 'settings' ] = { changed: [], unavailable: [] };
	for ( const key of pushSetting.options ) {
		const previous = before.options[ key ];
		const current = after.options[ key ];
		if ( previous === undefined || current === undefined ) {
			settings.unavailable.push( key );
		} else if ( ! isDeepStrictEqual( previous, current ) ) {
			settings.changed.push( key );
		}
	}
	const content = before.content?.map( ( { type, items: previous } ) => {
		const current = after.content?.find( ( collection ) => collection.type === type )?.items;
		if ( ! previous || ! current ) return { type, counts: null };
		const counts = { added: 0, updated: 0, removed: 0 };
		for ( const [ id, record ] of current ) {
			if ( ! previous.has( id ) ) {
				counts.added++;
			} else if ( ! isDeepStrictEqual( previous.get( id ), record ) ) {
				counts.updated++;
			}
		}
		for ( const id of previous.keys() ) {
			if ( ! current.has( id ) ) counts.removed++;
		}
		return { type, counts };
	} );
	return { settings, ...( content && { content } ) };
}
