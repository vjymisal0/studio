import { afterEach, describe, expect, it, vi } from 'vitest';
import { comparePushSnapshots, readPushSnapshot } from '../push-change-report';

afterEach( () => vi.unstubAllGlobals() );

function records( items: unknown[], count = items.length ) {
	return Response.json( items, { headers: { 'X-WP-Total': String( count ) } } );
}

describe( 'live push change report', () => {
	it( 'separates additions, edits and removals even if the total is unchanged', async () => {
		let after = false;
		vi.stubGlobal(
			'fetch',
			vi.fn( async ( url: URL ) => {
				switch ( url.pathname.split( '/' ).at( -1 ) ) {
					case 'settings':
						return Response.json( {
							title: after ? 'After' : 'Before',
							description: '',
							default_comment_status: 'open',
						} );
					case 'themes':
						return new Response( null, { status: 403 } );
					case 'plugins':
						return Response.json(
							( after ? [ 'b', 'a' ] : [ 'a', 'b' ] ).map( ( plugin ) => ( { plugin } ) )
						);
					case 'posts':
						expect( url.searchParams.get( 'context' ) ).toBe( 'edit' );
						return records(
							after
								? [ { id: 2, title: { raw: 'Edited' } }, { id: 3 } ]
								: [ { id: 1 }, { id: 2, title: { raw: 'Original' } } ]
						);
					case 'media':
						return after ? new Response( null, { status: 503 } ) : records( [ { id: 1 } ] );
					default:
						return records( [] );
				}
			} )
		);

		const before = await readPushSnapshot( 'token', 42, true );
		after = true;
		const report = comparePushSnapshots( before, await readPushSnapshot( 'token', 42, true ) );
		expect( report.settings ).toEqual( { changed: [ 'title' ], unavailable: [ 'theme' ] } );
		expect( report.content ).toContainEqual( {
			type: 'posts',
			counts: { added: 1, updated: 1, removed: 1 },
		} );
		expect( report.content ).toContainEqual( { type: 'media', counts: null } );
		expect( report.content ).toContainEqual( {
			type: 'pages',
			counts: { added: 0, updated: 0, removed: 0 },
		} );
	} );

	it( 'compares complete paginated collections and skips collections beyond the read limit', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn( async ( url: URL ) => {
				if ( url.pathname.endsWith( '/posts' ) ) {
					return url.searchParams.get( 'page' ) === '1'
						? records(
								Array.from( { length: 100 }, ( _, index ) => ( { id: index + 1 } ) ),
								101
						  )
						: records( [ { id: 101 } ], 101 );
				}
				if ( url.pathname.endsWith( '/tags' ) ) return records( [], 501 );
				return new Response( null, { status: 403 } );
			} )
		);

		const snapshot = await readPushSnapshot( 'token', 42, true );
		const report = comparePushSnapshots( snapshot, snapshot );
		expect( snapshot.content?.find( ( { type } ) => type === 'posts' )?.items?.size ).toBe( 101 );
		expect( report.content ).toContainEqual( {
			type: 'posts',
			counts: { added: 0, updated: 0, removed: 0 },
		} );
		expect( report.content ).toContainEqual( { type: 'tags', counts: null } );
	} );

	it( 'only queries settings for a files-only push', async () => {
		const fetcher = vi.fn( async () => new Response( null, { status: 403 } ) );
		vi.stubGlobal( 'fetch', fetcher );
		const snapshot = await readPushSnapshot( 'token', 42, false );
		expect( fetcher ).toHaveBeenCalledTimes( 3 );
		expect( comparePushSnapshots( snapshot, snapshot ) ).not.toHaveProperty( 'content' );
	} );
} );
