using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Planora.Todo.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class BindFriendshipEpochs : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "FriendshipEpoch",
                schema: "todo",
                table: "todo_item_workers",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "FriendshipEpoch",
                schema: "todo",
                table: "todo_item_shares",
                type: "uuid",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            throw new NotSupportedException(
                "Removing friendship access epochs could reactivate earlier grants. Use a coordinated privacy-preserving recovery plan.");
        }
    }
}
