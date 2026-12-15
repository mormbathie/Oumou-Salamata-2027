import { AcademicTransitionService } from './academic-transition.service';
import { AcademicTransitionController } from './academic-transition.controller';
import { Module } from '@nestjs/common';
import { ClassesService } from './classes.service';
import { ClassesController } from './classes.controller';
import { UsersModule } from '../users/users.module';
import { ArabicClassesService } from './arabic-classes.service';
import { ArabicClassesController } from './arabic-classes.controller';

@Module({
  imports: [UsersModule],
  controllers: [ClassesController, AcademicTransitionController, ArabicClassesController],
  providers: [ClassesService, AcademicTransitionService, ArabicClassesService],
  exports: [ClassesService, ArabicClassesService],
})
export class ClassesModule {}
