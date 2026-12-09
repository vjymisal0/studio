import { __, sprintf } from '@wordpress/i18n';
import type { PushChangeReport } from '@studio/providers/wpcom';

export function describePushChangeReport( { settings, content }: PushChangeReport ): string {
	const settingsLabels = {
		title: __( 'Site title' ),
		tagline: __( 'Tagline' ),
		theme: __( 'Active theme' ),
		plugins: __( 'Active plugins' ),
		comments: __( 'Comments on new posts' ),
	};
	const contentLabels = {
		posts: __( 'Posts' ),
		pages: __( 'Pages' ),
		categories: __( 'Categories' ),
		tags: __( 'Tags' ),
		media: __( 'Media' ),
	};
	const lines = [];
	if ( settings.changed.length ) {
		lines.push(
			/* translators: %s: list of setting names */
			sprintf(
				__( 'Settings changed: %s' ),
				settings.changed.map( ( key ) => settingsLabels[ key ] ).join( ', ' )
			)
		);
	} else if ( ! settings.unavailable.length ) {
		lines.push( __( 'No changes detected in live settings.' ) );
	}
	if ( settings.unavailable.length ) {
		lines.push(
			/* translators: %s: list of setting names */
			sprintf(
				__( 'Settings unavailable: %s' ),
				settings.unavailable.map( ( key ) => settingsLabels[ key ] ).join( ', ' )
			)
		);
	}
	for ( const { type, counts } of content ?? [] ) {
		lines.push(
			counts
				? /* translators: %1$s: content type, %2$d: added count, %3$d: updated count, %4$d: removed count */
				  sprintf(
						__( '%1$s: %2$d added, %3$d updated, %4$d removed' ),
						contentLabels[ type ],
						counts.added,
						counts.updated,
						counts.removed
				  )
				: /* translators: %s: content type */
				  sprintf( __( '%s: change counts unavailable' ), contentLabels[ type ] )
		);
	}
	return lines.join( '\n' );
}
