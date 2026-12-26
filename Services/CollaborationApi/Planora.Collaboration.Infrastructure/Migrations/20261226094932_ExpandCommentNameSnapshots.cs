using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Planora.Collaboration.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class ExpandCommentNameSnapshots : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<string>(
                name: "ReplyToAuthorName",
                schema: "collaboration",
                table: "comments",
                type: "character varying(201)",
                maxLength: 201,
                nullable: true,
                oldClrType: typeof(string),
                oldType: "character varying(200)",
                oldMaxLength: 200,
                oldNullable: true);

            migrationBuilder.AlterColumn<string>(
                name: "AuthorName",
                schema: "collaboration",
                table: "comments",
                type: "character varying(201)",
                maxLength: 201,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "character varying(200)",
                oldMaxLength: 200);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Never silently shorten an existing name on rollback. Check while holding
            // the same exclusive lock that ALTER COLUMN will require.
            migrationBuilder.Sql("""
                LOCK TABLE collaboration.comments IN ACCESS EXCLUSIVE MODE;
                DO $guard$
                BEGIN
                    IF EXISTS (
                        SELECT 1 FROM collaboration.comments
                        WHERE char_length("AuthorName") > 200 OR char_length("ReplyToAuthorName") > 200
                    ) THEN
                        RAISE EXCEPTION 'Cannot narrow comment names while snapshots exceed 200 characters'
                            USING ERRCODE = '22001';
                    END IF;
                END $guard$;
                """);

            migrationBuilder.AlterColumn<string>(
                name: "ReplyToAuthorName",
                schema: "collaboration",
                table: "comments",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true,
                oldClrType: typeof(string),
                oldType: "character varying(201)",
                oldMaxLength: 201,
                oldNullable: true);

            migrationBuilder.AlterColumn<string>(
                name: "AuthorName",
                schema: "collaboration",
                table: "comments",
                type: "character varying(200)",
                maxLength: 200,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "character varying(201)",
                oldMaxLength: 201);
        }
    }
}
