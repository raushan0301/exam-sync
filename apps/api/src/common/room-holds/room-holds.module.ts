import { Global, Module } from '@nestjs/common';
import { RoomHoldsService } from './room-holds.service';
import { RoomSharesService } from './room-shares.service';
import { RoomSharesController } from './room-shares.controller';

/** Global so quiz approval, room allocation, suggestions and session cancel can all use it without import cycles. */
@Global()
@Module({
  controllers: [RoomSharesController],
  providers: [RoomHoldsService, RoomSharesService],
  exports: [RoomHoldsService, RoomSharesService],
})
export class RoomHoldsModule {}
